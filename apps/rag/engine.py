import os
import time
import hashlib
from collections import OrderedDict
from langchain_core.runnables import RunnableLambda
from pathlib import Path
from pymilvus import AnnSearchRequest, DataType, Function, FunctionType, MilvusClient, RRFRanker
from core import chunks, fingerprint, prepare, ranked

class Engine:
    def __init__(self, models):
        self.models = models
        self.path = Path(os.getenv("RAG_DOCUMENT", "/knowledge/yoho-knowledge.md"))
        self.db = MilvusClient(uri=os.getenv("MILVUS_URI", "http://rag-milvus:19530"), timeout=15)
        self.name = ""
        self.count = 0
        self.digest = ""
        self.cache = OrderedDict()
        self.cache_hits = 0
        self.requests = 0
        self.query_chain = RunnableLambda(lambda payload: prepare(payload["question"], payload["previous"]))
        self.rebuild()

    def rebuild(self):
        markdown = self.path.read_text(encoding="utf-8-sig").replace("\r\n", "\n")
        revision = self.models.revision + "|tokens:" + str(self.models.length)
        digest = fingerprint(markdown, self.models.name, revision)
        name = "yoho_kb_" + digest
        records = chunks(markdown)
        if self.db.has_collection(collection_name=name):
            actual = int(self.db.get_collection_stats(collection_name=name)["row_count"])
            if actual != len(records):
                if name == self.name:
                    raise RuntimeError("Active index is incomplete")
                self.db.drop_collection(collection_name=name)
        if not self.db.has_collection(collection_name=name):
            schema = MilvusClient.create_schema(auto_id=False, enable_dynamic_field=False)
            schema.add_field("id", DataType.VARCHAR, is_primary=True, max_length=64)
            schema.add_field("source", DataType.VARCHAR, max_length=256)
            schema.add_field("section", DataType.VARCHAR, max_length=512)
            schema.add_field("title", DataType.VARCHAR, max_length=512)
            # Preserve Chinese and English terms such as UID, WebM and yoho.
            schema.add_field("text", DataType.VARCHAR, max_length=8192, enable_analyzer=True,
                             analyzer_params={"tokenizer": "jieba", "filter": ["lowercase"]})
            schema.add_field("dense", DataType.FLOAT_VECTOR, dim=1024)
            schema.add_field("sparse", DataType.SPARSE_FLOAT_VECTOR)
            schema.add_function(Function(name="text_bm25", function_type=FunctionType.BM25,
                                         input_field_names=["text"], output_field_names=["sparse"]))
            indices = self.db.prepare_index_params()
            indices.add_index(field_name="dense", index_type="HNSW", metric_type="COSINE",
                              params={"M": 16, "efConstruction": 128})
            indices.add_index(field_name="sparse", index_type="SPARSE_INVERTED_INDEX", metric_type="BM25",
                              params={"inverted_index_algo": "DAAT_MAXSCORE"})
            self.db.create_collection(collection_name=name, schema=schema, index_params=indices, consistency_level="Strong")
            for start in range(0, len(records), 16):
                batch = records[start:start+16]
                vectors = self.models.encode([row.text for row in batch])
                self.db.insert(collection_name=name, data=[{**row.row(), "dense": vector} for row, vector in zip(batch, vectors)])
            self.db.flush(collection_name=name)
        self.db.load_collection(collection_name=name)
        actual = int(self.db.get_collection_stats(collection_name=name)["row_count"])
        if actual != len(records):
            raise RuntimeError("Index verification failed")
        self.name, self.count, self.digest = name, actual, digest
        self.cache.clear()
        return self.status()

    def status(self):
        self.db.get_collection_stats(collection_name=self.name)
        current = self.path.read_text(encoding="utf-8-sig").replace("\r\n", "\n")
        return {**self.models.status(), "collection": self.name, "chunks": self.count,
                "document_sha": self.digest, "pipeline": "langchain", "cache_hits": self.cache_hits, "requests": self.requests,
                "needs_reindex": fingerprint(current, self.models.name, self.models.revision + "|tokens:" + str(self.models.length)) != self.digest}

    def search(self, question, previous, top_k):
        start = time.monotonic()
        self.requests += 1
        queries = self.query_chain.invoke({"question": question, "previous": previous})
        cache_key = hashlib.sha256(repr((self.name, queries, top_k, os.getenv("RAG_MIN_SCORE", "0.15"))).encode()).hexdigest()
        cached = self.cache.get(cache_key)
        if cached and time.monotonic() - cached[0] < 60:
            self.cache.move_to_end(cache_key)
            self.cache_hits += 1
            return {**cached[1], "queries": queries, "cache_hit": True, "elapsed_ms": round((time.monotonic()-start)*1000)}
        dense = self.models.encode(queries)
        requests = []
        for query, vector in zip(queries, dense):
            requests.extend([
                AnnSearchRequest(data=[vector], anns_field="dense", param={"metric_type": "COSINE", "params": {"ef": 64}}, limit=20),
                AnnSearchRequest(data=[query], anns_field="sparse", param={"metric_type": "BM25", "params": {}}, limit=20),
            ])
        found = self.db.hybrid_search(collection_name=self.name, reqs=requests, ranker=RRFRanker(k=60),
            limit=20, output_fields=["source", "section", "title", "text"], timeout=15)[0]
        candidates, seen = [], set()
        for hit in found:
            key = str(hit["id"])
            if key not in seen:
                seen.add(key)
                candidates.append({**dict(hit["entity"]), "id": key, "fusion_score": float(hit["distance"])})
        scores = self.models.score(queries[-1], [row["text"] for row in candidates]) if candidates else []
        hits = ranked(candidates, scores, top_k, float(os.getenv("RAG_MIN_SCORE", "0.15")))
        result = {"collection": self.name, "routes": len(requests), "candidate_count": len(candidates), "hits": hits}
        self.cache[cache_key] = (time.monotonic(), result)
        while len(self.cache) > 128:
            self.cache.popitem(last=False)
        return {**result, "queries": queries, "cache_hit": False, "elapsed_ms": round((time.monotonic()-start)*1000)}

