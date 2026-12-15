import importlib
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from core import chunks, fingerprint, prepare, ranked

class CoreTests(unittest.TestCase):
    def test_real_knowledge_covers_each_feature_and_contains_no_private_source(self):
        text = (Path(__file__).resolve().parents[2] / "server/yoho-knowledge.md").read_text(encoding="utf-8-sig")
        rows = chunks(text)
        titles = {line[4:].strip() for line in text.splitlines() if line.startswith("### ")}
        self.assertEqual({row.title for row in rows}, titles)
        self.assertGreaterEqual(len(titles), 57)
        self.assertEqual(len({row.id for row in rows}), len(rows))
        self.assertTrue(all(row.source == "apps/server/yoho-knowledge.md" for row in rows))
        self.assertTrue(all("**功能说明**" in "".join(r.text for r in rows if r.title == t) for t in titles))

    def test_long_features_split_without_losing_tail(self):
        body = "".join(f"片段{i:04d}|" for i in range(250)) + "结束标记"
        rows = chunks("## 账号\n### 资料\n" + body, 120, 20)
        self.assertGreater(len(rows), 10)
        self.assertTrue(rows[-1].text.endswith("结束标记"))
        for i in range(250):
            self.assertIn(f"片段{i:04d}|", "".join(row.text for row in rows))
        with self.assertRaises(ValueError):
            chunks("plain text")
        with self.assertRaises(ValueError):
            chunks("## A\n### B\ntext", 10, 10)

    def test_query_rewrite_is_bounded_and_keeps_original(self):
        variants = prepare(" ＵＩＤ  密码忘了怎么办 ")
        self.assertEqual(variants[0], "UID 密码忘了怎么办")
        self.assertIn("找回密码", variants[1])
        self.assertEqual(len(prepare("如何注册")), 1)

    def test_short_followup_uses_only_previous_question(self):
        self.assertEqual(prepare("手机上呢", ["旧问题", "怎样转发私信"])[-1], "怎样转发私信 手机上呢")
        self.assertEqual(prepare("为什么天空是蓝色的", ["怎样转发私信"]), ["为什么天空是蓝色的"])
        self.assertLessEqual(len(prepare("怎么操作", ["x" * 2000])[-1]), 170)

    def test_fingerprint_tracks_document_and_model_revision(self):
        a = fingerprint("doc", "model", "revision")
        self.assertNotEqual(a, fingerprint("doc2", "model", "revision"))
        self.assertNotEqual(a, fingerprint("doc", "model", "revision2"))
        self.assertEqual(a, fingerprint("doc", "model", "revision"))

    def test_cross_encoder_overrides_fusion_and_applies_threshold(self):
        rows = [{"id": "a", "fusion_score": .9}, {"id": "b", "fusion_score": .1}]
        self.assertEqual(ranked(rows, [.01, .99], 5, .15)[0]["id"], "b")
        self.assertEqual(ranked(rows, [.01, .02], 5, .15), [])
        with self.assertRaises(ValueError):
            ranked(rows, [.99], 5, .15)

class Schema:
    def __init__(self):
        self.fields, self.functions = {}, []
    def add_field(self, name, datatype, **kwargs):
        self.fields[name] = (datatype, kwargs)
    def add_function(self, function):
        self.functions.append(function)

class Indices:
    def __init__(self):
        self.rows = []
    def add_index(self, **kwargs):
        self.rows.append(kwargs)

class Client:
    def __init__(self, **kwargs):
        self.tables, self.inserts = {}, 0
        self.schema, self.indices, self.requests = None, None, []
    @staticmethod
    def create_schema(**kwargs):
        return Schema()
    def prepare_index_params(self):
        return Indices()
    def has_collection(self, collection_name):
        return collection_name in self.tables
    def get_collection_stats(self, collection_name):
        return {"row_count": len(self.tables[collection_name])}
    def drop_collection(self, collection_name):
        del self.tables[collection_name]
    def create_collection(self, collection_name, schema, index_params, **kwargs):
        self.tables[collection_name] = []
        self.schema, self.indices = schema, index_params
    def insert(self, collection_name, data):
        self.tables[collection_name].extend(data)
        self.inserts += 1
    def flush(self, **kwargs):
        pass
    def load_collection(self, **kwargs):
        pass
    def hybrid_search(self, collection_name, reqs, **kwargs):
        self.requests = reqs
        rows = self.tables[collection_name]
        result = [{"id": r["id"], "entity": {k:v for k,v in r.items() if k != "dense"}, "distance": .9-i*.2} for i,r in enumerate(rows)]
        return [[*result, result[0]]]

class Models:
    name, revision, length = "bge-m3", "test-revision", 768
    def encode(self, texts):
        return [[1.0] * 1024 for _ in texts]
    def score(self, question, texts):
        return [.99 if "正确步骤" in text else .01 for text in texts]
    def status(self):
        return {"device": "cuda:0"}

class EngineTests(unittest.TestCase):
    def setUp(self):
        fake = types.ModuleType("pymilvus")
        fake.MilvusClient = Client
        fake.DataType = types.SimpleNamespace(VARCHAR="VARCHAR", FLOAT_VECTOR="FLOAT_VECTOR", SPARSE_FLOAT_VECTOR="SPARSE_FLOAT_VECTOR")
        fake.FunctionType = types.SimpleNamespace(BM25="BM25")
        fake.Function = lambda **kwargs: kwargs
        fake.AnnSearchRequest = lambda **kwargs: kwargs
        fake.RRFRanker = lambda **kwargs: kwargs
        self.modules = patch.dict(sys.modules, {"pymilvus": fake})
        self.modules.start()
        self.engine_class = importlib.import_module("engine").Engine
        self.directory = tempfile.TemporaryDirectory()
        self.document = Path(self.directory.name) / "knowledge.md"
        self.document.write_text("## 指南\n### 无关\n普通内容\n### 找回密码\n正确步骤", encoding="utf-8")
        self.env = patch.dict("os.environ", {"RAG_DOCUMENT": str(self.document), "RAG_MIN_SCORE": "0.15"})
        self.env.start()
        self.engine = self.engine_class(Models())

    def tearDown(self):
        sys.modules.pop("engine", None)
        self.modules.stop()
        self.env.stop()
        self.directory.cleanup()

    def test_schema_uses_true_bm25_and_normalized_dense_vectors(self):
        schema = self.engine.db.schema
        self.assertEqual(schema.fields["dense"][1]["dim"], 1024)
        self.assertEqual(schema.functions[0]["function_type"], "BM25")
        self.assertEqual(schema.fields["text"][1]["analyzer_params"]["tokenizer"], "jieba")
        self.assertEqual({i["metric_type"] for i in self.engine.db.indices.rows}, {"COSINE", "BM25"})

    def test_four_routes_deduplicate_and_rerank(self):
        result = self.engine.search("密码忘了", [], 5)
        self.assertEqual(result["routes"], 4)
        self.assertEqual(result["candidate_count"], 2)
        self.assertEqual([h["title"] for h in result["hits"]], ["找回密码"])
        self.assertEqual({r["anns_field"] for r in self.engine.db.requests}, {"dense", "sparse"})

    def test_retrieval_cache_hits_and_is_invalidated_on_document_rebuild(self):
        first = self.engine.search("怎样操作", [], 5)
        with patch.object(self.engine.models, "encode", side_effect=AssertionError("cache must avoid inference")):
            cached = self.engine.search("怎样操作", [], 5)
        self.assertFalse(first["cache_hit"])
        self.assertTrue(cached["cache_hit"])
        self.assertEqual(cached["hits"], first["hits"])
        self.engine.rebuild()
        self.assertFalse(self.engine.cache)
        self.assertFalse(self.engine.search("怎样操作", [], 5)["cache_hit"])

    def test_reindex_is_idempotent_and_deleted_sections_leave_active_index(self):
        first, writes = self.engine.name, self.engine.db.inserts
        self.engine.rebuild()
        self.assertEqual(self.engine.db.inserts, writes)
        self.document.write_text("## 指南\n### 新功能\n正确步骤", encoding="utf-8")
        self.assertTrue(self.engine.status()["needs_reindex"])
        self.engine.rebuild()
        self.assertNotEqual(self.engine.name, first)
        self.assertEqual(self.engine.search("新功能", [], 5)["hits"][0]["title"], "新功能")
        self.assertIn(first, self.engine.db.tables)

    def test_failed_build_keeps_the_old_collection(self):
        old = self.engine.name
        self.document.write_text("## 指南\n### 新功能\n正确步骤", encoding="utf-8")
        with patch.object(self.engine.models, "encode", side_effect=RuntimeError("model unavailable")):
            with self.assertRaises(RuntimeError):
                self.engine.rebuild()
        self.assertEqual(self.engine.name, old)
        self.assertEqual(self.engine.search("密码忘了", [], 5)["hits"][0]["title"], "找回密码")

if __name__ == "__main__":
    unittest.main()

