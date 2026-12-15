"""BGE-M3 CLS embeddings and BGE reranker. GPU inference only."""
import gc
import os
import numpy as np
import torch
from transformers import AutoModel, AutoModelForSequenceClassification, AutoTokenizer

class Models:
    def __init__(self):
        if not torch.cuda.is_available():
            raise RuntimeError("CUDA is required. CPU inference is disabled.")
        self.device = "cuda:0"
        self.name = os.getenv("RAG_EMBED_MODEL", "BAAI/bge-m3")
        self.rerank_name = os.getenv("RAG_RERANK_MODEL", "BAAI/bge-reranker-v2-m3")
        self.length = int(os.getenv("RAG_MAX_TOKENS", "768"))
        self.batch = int(os.getenv("RAG_BATCH_SIZE", "2"))
        if not 128 <= self.length <= 1024 or not 1 <= self.batch <= 8:
            raise ValueError("Invalid model limits")
        common = {"trust_remote_code": False, "weights_only": True, "torch_dtype": torch.float16, "low_cpu_mem_usage": True}
        revision = os.getenv("RAG_EMBED_REVISION", "5617a9f61b028005a4858fdac845db406aefb181")
        self.tokenizer = AutoTokenizer.from_pretrained(self.name, revision=revision, trust_remote_code=False)
        # Official BGE-M3 publishes pytorch_model.bin. PyTorch 2.6 loads weights only.
        self.embed = AutoModel.from_pretrained(self.name, revision=revision, use_safetensors=False, **common).eval().cpu()
        rerank_revision = os.getenv("RAG_RERANK_REVISION", "953dc6f6f85a1b2dbfca4c34a2796e7dde08d41e")
        self.rerank_tokenizer = AutoTokenizer.from_pretrained(self.rerank_name, revision=rerank_revision, trust_remote_code=False)
        self.rerank = AutoModelForSequenceClassification.from_pretrained(self.rerank_name, revision=rerank_revision, use_safetensors=True, **common).eval().cpu()
        self.revision = self.embed.config._commit_hash or revision
        self.rerank_revision = self.rerank.config._commit_hash or rerank_revision
        if self.embed.config.hidden_size != 1024:
            raise RuntimeError("Expected 1024 dimensions")
        self.encode(["知识库"])
        self.score("知识库", ["知识库说明"])

    def activate(self, which):
        other = self.rerank if which is self.embed else self.embed
        other.cpu()
        gc.collect()
        torch.cuda.empty_cache()
        which.to(self.device)
        if next(which.parameters()).device.type != "cuda":
            raise RuntimeError("GPU inference is required")

    @torch.inference_mode()
    def encode(self, texts):
        self.activate(self.embed)
        values = []
        for i in range(0, len(texts), self.batch):
            inputs = self.tokenizer(texts[i:i+self.batch], padding=True, truncation=True, max_length=self.length, return_tensors="pt").to(self.device)
            vectors = self.embed(**inputs).last_hidden_state[:, 0]
            vectors = torch.nn.functional.normalize(vectors.float(), p=2, dim=1)
            values.extend(vectors.cpu().numpy().tolist())
        if not np.isfinite(values).all():
            raise RuntimeError("Nonfinite embeddings")
        return values

    @torch.inference_mode()
    def score(self, question, passages):
        self.activate(self.rerank)
        values = []
        for text in passages:
            batch = self.rerank_tokenizer(question[:500], text, padding=True, truncation="only_second", max_length=1024, return_tensors="pt").to(self.device)
            score = self.rerank(**batch).logits.view(-1).float().sigmoid().item()
            if not np.isfinite(score):
                raise RuntimeError("Nonfinite reranking score")
            values.append(score)
        return values

    def status(self):
        return {"device": self.device, "gpu": torch.cuda.get_device_name(0),
                "embed_model": self.name, "embed_revision": self.revision,
                "reranker": self.rerank_name, "rerank_revision": self.rerank_revision}

