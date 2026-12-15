# Photo recognition (MolScribe on CPU). The first layers repeat research/cv/Dockerfile
# line for line, so a machine that ran the experiment reuses them from the build cache.
FROM python:3.10-slim
RUN apt-get update && apt-get install -y --no-install-recommends git libgl1 libglib2.0-0 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch==2.1.2 torchvision==0.16.2 --extra-index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir "numpy<2" opencv-python==4.9.0.80 opencv-python-headless==4.9.0.80 rdkit==2023.9.6 git+https://github.com/thomas0809/MolScribe.git@main huggingface_hub==0.23.4 scipy
RUN python -c "from huggingface_hub import hf_hub_download; print(hf_hub_download('yujieq/MolScribe','swin_base_char_aux_1m.pth', local_dir='/models'))"
RUN apt-get update && apt-get install -y --no-install-recommends libxrender1 libxext6 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir fastapi uvicorn
# A small file can unpack into a huge bitmap; OpenCV refuses anything above this.
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HOME=/tmp MOLSCRIBE_CKPT=/models/swin_base_char_aux_1m.pth OPENCV_IO_MAX_IMAGE_PIXELS=64000000
WORKDIR /app
COPY research/cv/preprocess.py research/cv/pencil.py research/cv/
COPY ocsr/service.py ocsr/
USER 65534:65534
CMD ["python","ocsr/service.py","--host","0.0.0.0","--port","8766"]
