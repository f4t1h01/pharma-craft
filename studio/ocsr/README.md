# Structure from a photo (OCSR service)

Studio → **From photo**: upload or take a photo of a printed or drawn structure, see what
the recogniser read, and open it in the editor.

The service runs the pipeline measured in `research/cv`: capture-aware preprocessing
(`research/cv/preprocess.py`, imported unchanged) and then the frozen MolScribe checkpoint
`swin_base_char_aux_1m.pth`. Each request also reads the raw photo in the same batch, so the
dialog shows the baseline next to our pipeline. It runs on the GPU when CUDA is available
and on the CPU otherwise.

```
browser ──POST /api/recognize──► engine/server.py :8765 ──► ocsr/service.py :8766 (MolScribe)
```

The service needs its own Python 3.10 environment, because MolScribe pins OpenNMT-py 2.2 and
numpy<2. The engine only forwards the request. If the service is down, the dialog says so
and the rest of the studio still works.

## Setup (once, ~1.7 GB with the checkpoint)

```
cd studio
uv venv ocsr/.venv --python 3.10
uv pip install --python ocsr/.venv torch==2.1.2 torchvision==0.16.2 --index-url https://download.pytorch.org/whl/cpu
uv pip install --python ocsr/.venv -r ocsr/requirements.txt
ocsr/.venv/Scripts/python -c "from huggingface_hub import hf_hub_download; hf_hub_download('yujieq/MolScribe','swin_base_char_aux_1m.pth', local_dir='ocsr/models')"
uv venv engine/.venv --python 3.12
uv pip install --python engine/.venv -r engine/requirements-dev.txt
```

On Linux/macOS use `.venv/bin/python` instead of `.venv/Scripts/python`.

## Run the demo

```
cd studio
powershell -ExecutionPolicy Bypass -File ocsr/demo.ps1
```

Or start the two processes yourself: `ocsr/.venv/Scripts/python ocsr/service.py`, then
`cd engine && .venv/Scripts/python server.py`. Open http://127.0.0.1:8765, go to
Structure studio and click **From photo**. Three sample captures from the experiment are
built in (`dist/data/photo-samples/`).

`GET /api/recognize/status` reports whether the model has loaded and on which device.

## Limits

- Expect the accuracy measured in the paper: about 57% exact match on degraded photos, and
  worse on blurred ones. Always check the structure before using its properties.
- One structure per photo. Crop or frame it so the drawing fills most of the picture.

## On the server

`compose.test.yaml` runs the service as the `ocsr` container (`infra/ocsr.Dockerfile`, CPU,
2 GB memory limit). The path is nginx (15 MB, 12 photos a minute per address) → NestJS
`POST /api/recognize` → engine → `ocsr`. At most four photos are processed or queued at once.
