# CPU-only image for the OCSR robustness experiment. Pinned to the versions MolScribe
# was released with; Python 3.10 because OpenNMT-py 2.2 does not install on 3.12.
FROM python:3.10-slim
RUN apt-get update && apt-get install -y --no-install-recommends git libgl1 libglib2.0-0 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch==2.1.2 torchvision==0.16.2 --extra-index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir "numpy<2" opencv-python==4.9.0.80 opencv-python-headless==4.9.0.80 rdkit==2023.9.6 git+https://github.com/thomas0809/MolScribe.git@main huggingface_hub==0.23.4 scipy
RUN python -c "from huggingface_hub import hf_hub_download; print(hf_hub_download('yujieq/MolScribe','swin_base_char_aux_1m.pth', local_dir='/models'))"
RUN apt-get update && apt-get install -y --no-install-recommends libxrender1 libxext6 && rm -rf /var/lib/apt/lists/*
WORKDIR /work
