FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    libsm6 \
    libxext6 \
    libxrender1 \
    libxcb1 \
    && rm -rf /var/lib/apt/lists/*

COPY services/vision/requirements.txt services/vision/requirements-ocr.txt ./
RUN pip install --no-cache-dir -r requirements-ocr.txt

COPY services/vision/vision ./vision
COPY services/vision/config/gate.example.json ./config/gate.example.json

ENV VISION_HTTP_HOST=0.0.0.0
ENV VISION_HTTP_PORT=8000
EXPOSE 8000

CMD ["python", "-m", "vision.http_server", "--settings", "config/gate.example.json", "--host", "0.0.0.0", "--port", "8000"]
