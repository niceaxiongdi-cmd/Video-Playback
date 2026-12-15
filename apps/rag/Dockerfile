FROM pytorch/pytorch:2.6.0-cuda12.4-cudnn9-runtime
WORKDIR /opt/rag
ENV PYTHONUNBUFFERED=1 HF_HOME=/models HF_HUB_DISABLE_TELEMETRY=1 TOKENIZERS_PARALLELISM=false LANGCHAIN_TRACING_V2=false LANGSMITH_TRACING=false
COPY apps/rag/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && pip check
COPY apps/rag/*.py ./
EXPOSE 8105
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8105", "--workers", "1", "--no-access-log"]

