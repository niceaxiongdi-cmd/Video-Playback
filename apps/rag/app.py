import hmac
import logging
import os
from threading import BoundedSemaphore
from contextlib import asynccontextmanager
from threading import Lock
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

log = logging.getLogger("yoho-rag")
lock = Lock()
waiting = BoundedSemaphore(8)
engine = None

@asynccontextmanager
async def lifespan(app):
    global engine
    if len(os.getenv("RAG_API_TOKEN", "")) < 24:
        raise RuntimeError("Set RAG_API_TOKEN to at least 24 characters")
    from models import Models
    from engine import Engine
    engine = Engine(Models())
    log.info("GPU knowledge index is ready")
    yield
    engine.db.close()

app = FastAPI(title="yoho knowledge RAG", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

def auth(authorization: str = Header(default="")):
    if not hmac.compare_digest(authorization, "Bearer " + os.getenv("RAG_API_TOKEN", "")):
        raise HTTPException(401, "Unauthorized")

class Query(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    previous: list[str] = Field(default_factory=list, max_length=3)
    top_k: int = Field(default=5, ge=1, le=8)

def invoke(work):
    if not waiting.acquire(blocking=False):
        raise HTTPException(429, "GPU is busy")
    if not lock.acquire(timeout=10):
        waiting.release()
        raise HTTPException(429, "GPU queue timeout")
    try:
        if engine is None:
            raise HTTPException(503, "Not ready")
        return work()
    except HTTPException:
        raise
    except Exception:
        log.error("RAG operation failed", exc_info=False)
        raise HTTPException(503, "Retrieval unavailable") from None
    finally:
        lock.release()
        waiting.release()

@app.get("/health/live")
def live():
    return {"status": "alive"}

@app.get("/health/ready", dependencies=[Depends(auth)])
def ready():
    return invoke(lambda: {"status": "ready", **engine.status()})

@app.post("/query", dependencies=[Depends(auth)])
def query(body: Query):
    if not body.question.strip() or any(len(p) > 2000 for p in body.previous):
        raise HTTPException(422, "Invalid question")
    return invoke(lambda: engine.search(body.question, body.previous, body.top_k))

@app.post("/reindex", dependencies=[Depends(auth)])
def reindex():
    return invoke(lambda: engine.rebuild())

