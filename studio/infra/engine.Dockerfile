FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libxrender1 libxext6 libsm6 libgomp1 && rm -rf /var/lib/apt/lists/*
COPY engine/requirements.txt engine/
RUN pip install --no-cache-dir -r engine/requirements.txt && mkdir -p dist
RUN apt-get update && apt-get install -y --no-install-recommends libexpat1 && rm -rf /var/lib/apt/lists/*
COPY engine/ engine/
USER 65534:65534
CMD ["python","engine/server.py","--host","0.0.0.0","--port","8765"]
