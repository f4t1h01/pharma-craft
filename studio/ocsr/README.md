# Structure from a photo (OCSR service)

Open **Structure studio → From photo**. The default **Library · On device** mode
checks for similar drawings in the 40-compound library. It runs locally in the browser
using a 42 KiB static index. Compare atom labels, bonds and stereochemistry before
opening a suggestion. See [evaluation and reproduction](../research/cv/library.md).

Choose **MolScribe · Server** to read a diagram beyond the library. The browser only
uploads a photo when you press **Send to MolScribe**.

The service runs the pipeline measured in `research/cv`: capture-aware preprocessing
(`research/cv/preprocess.py`, imported unchanged) and then the frozen MolScribe checkpoint
`swin_base_char_aux_1m.pth`. The optional raw comparison uses two sequential model inputs.
By default only the preprocessed image is read. The service runs on the GPU when CUDA is available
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
Structure studio and click **From photo**. Four sample captures from the experiment are
built in (`dist/data/photo-samples/`), plus twelve AI-generated pencil drawings.

For a pencil drawing on squared or plain paper choose **Pencil on notebook paper**
(`?pencil=true`). It replaces the capture-aware step with `research/cv/pencil.py`, which
removes the blue ruling first. Crop away the table, the page edge and any red margin
line. Blue pen is not supported. See [the check](../research/cv/pencil.md).

`GET /api/recognize/status` reports whether the model has loaded and on which device.

## Limits

- The paper reports 56.7% exact match on simulated degraded captures. Real camera
  accuracy is unmeasured. Check the structure before using its properties.
- One structure per photo. Crop or frame it so the drawing fills most of the picture.

## On the server

The test stack runs MolScribe by default next to the on-device library search. From
studio/ with the existing host PostgreSQL configuration:

```sh
docker compose -f compose.test.yaml up -d --build

# Free its memory on the shared 4 GB host; the rest of Studio keeps working
docker compose -f compose.test.yaml stop ocsr
```

The service has a 2 GiB limit, two CPU cores and a 50 MP decode limit (current phones shoot 24 MP and more).
The worker accepts one request at a time and returns 503 when busy. The upload
limit is 15 MiB. The three core container limits sum to 1600 MiB. These limits
exclude host PostgreSQL, OS, build processes and other services. Measure actual
usage with docker stats and host monitoring.
