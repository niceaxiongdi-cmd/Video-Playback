"""Feature-aware LangChain documents, splitting, query normalization and ranking."""
import hashlib
import re
import unicodedata
from dataclasses import asdict, dataclass
from langchain_core.documents import Document
from langchain_text_splitters import RecursiveCharacterTextSplitter

SCHEMA_VERSION = "yoho-md-v2-langchain-bm25-jieba-cls1024"

@dataclass(frozen=True)
class Chunk:
    id: str
    source: str
    section: str
    title: str
    text: str

    def row(self):
        return asdict(self)

def chunks(markdown: str, size: int = 480, overlap: int = 60) -> list[Chunk]:
    if not 0 <= overlap < size:
        raise ValueError("Invalid overlap")
    section, title, body, result = "", "", [], []
    def flush():
        if not title:
            return
        text = "\n".join(body).strip()
        if not text:
            return
        splitter = RecursiveCharacterTextSplitter(chunk_size=size, chunk_overlap=overlap,
            separators=["\n\n", "\n", "。", "；", " ", ""], add_start_index=True)
        document = Document(page_content=text, metadata={"source": "apps/server/yoho-knowledge.md", "section": section, "title": title})
        for part in splitter.split_documents([document]):
            offset = part.metadata["start_index"]
            content = f"{section} / {title}\n{part.page_content}"
            key = hashlib.sha256((section + "\0" + title + "\0" + str(offset) + "\0" + content).encode()).hexdigest()
            result.append(Chunk(key, "apps/server/yoho-knowledge.md", section, title, content))
    for line in markdown.replace("\r\n", "\n").splitlines():
        if line.startswith("## "):
            flush()
            section, title, body = line[3:].strip(), "", []
        elif line.startswith("### "):
            flush()
            title, body = line[4:].strip(), []
        elif title:
            body.append(line)
    flush()
    if not result:
        raise ValueError("Knowledge file has no feature entries")
    return result

ALIASES = (
    ("忘了密码", "找回密码"), ("密码忘了", "找回密码"), ("登不上", "登录失败"),
    ("登录不了", "登录失败"), ("收不到码", "收不到验证码"), ("一块看", "一起看 私人影院"),
    ("共同看", "一起看 私人影院"), ("看过的", "观看历史"), ("最近看的", "观看历史"),
    ("收藏不见", "收藏为空"), ("没有声音", "音量 静音 语音"),
    ("模糊", "画质 清晰度"), ("封号", "封禁账号"), ("人工智能助手", "yoho助手"),
    ("怎么艾特", "如何 @ 提及"), ("关注我的人", "粉丝列表"),
)

def prepare(question: str, previous: list[str] | None = None) -> list[str]:
    original = re.sub(r"\s+", " ", unicodedata.normalize("NFKC", question)).strip()[:2000]
    if not original:
        raise ValueError("Empty question")
    processed = original
    for term, standard in ALIASES:
        processed = processed.replace(term, standard)
    if len(processed) < 35 and re.search(r"那|这个|怎么操作|在哪里|然后呢|手机上|移动端", processed) and previous:
        processed = re.sub(r"\s+", " ", previous[-1]).strip()[:160] + " " + processed
    return list(dict.fromkeys([original, processed]))

def fingerprint(markdown: str, embed_model: str, revision: str) -> str:
    return hashlib.sha256((SCHEMA_VERSION + "\n" + embed_model + "\n" + revision + "\n" + markdown).encode()).hexdigest()[:24]

def ranked(candidates: list[dict], scores: list[float], top_k: int, minimum: float) -> list[dict]:
    if len(scores) != len(candidates):
        raise ValueError("Reranker length mismatch")
    values = sorted(zip(candidates, scores), key=lambda pair: (-pair[1], -pair[0]["fusion_score"], pair[0]["id"]))
    return [{**row, "score": float(score)} for row, score in values if score >= minimum][:top_k]

