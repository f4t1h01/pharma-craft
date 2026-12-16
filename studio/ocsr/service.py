"""Photo-to-structure recognition service for the studio (OCSR).

Runs the pipeline from research/cv unchanged: the capture-aware preprocessing from
research/cv/preprocess.py feeds the frozen MolScribe checkpoint. With compare=1 the raw
photo is recognised in a separate batch to limit peak memory. With pencil=1 the photo goes
through research/cv/pencil.py instead, which removes notebook ruling.

It lives in its own Python 3.10 environment because MolScribe pins OpenNMT-py 2.2 and
numpy<2, which do not fit the engine's environment. The engine forwards
POST /api/recognize here, so the browser keeps talking to one origin.

Run:  ocsr/.venv/Scripts/python ocsr/service.py      (Linux/macOS: ocsr/.venv/bin/python)
"""
import argparse
import base64
import os
import sys
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

import cv2
import numpy as np
import torch
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from rdkit import Chem, RDLogger

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "research" / "cv"))
from pencil import pencil as pencil_aware  # noqa: E402
from preprocess import capture_aware  # noqa: E402  same code the experiment measured

RDLogger.DisableLog("rdApp.*")
BASE = Path(os.environ.get("MOLSCRIBE_CKPT", HERE / "models" / "swin_base_char_aux_1m.pth"))
# Our fine-tuned weights (research/cv/finetune) are too large for git. Without the file the
# service still starts, with the original MolScribe.
TUNED = Path(os.environ.get("PHARMACRAFT_CKPT", HERE / "models" / "pharmacraft_hand.pth"))
CHECKPOINT = TUNED if TUNED.exists() else BASE
MAX_UPLOAD = 15 * 1024 * 1024
# Phone photos are 12+ MP; the drawing ends up at 384 px inside MolScribe anyway, and
# non-local-means denoising on full resolution would take seconds.
MAX_SIDE = 1400
PREVIEW_SIDE = 480

state = {"model": None, "device": None, "error": None, "loadMs": None}
lock = threading.Lock()  # one batch at a time keeps CPU latency predictable
MAX_PENDING = 1  # bound the whole pipeline, including image decode and preprocessing
pending = 0  # touched only on the event loop


def load_model():
    from molscribe import MolScribe

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    if device.type == "cpu":
        torch.set_num_threads(max(1, min(2, (os.cpu_count() or 2) - 1)))
        cv2.setNumThreads(1)
    if not CHECKPOINT.exists():
        raise FileNotFoundError(f"MolScribe checkpoint not found at {CHECKPOINT}")
    t0 = time.perf_counter()
    model = MolScribe(str(CHECKPOINT), device=device)
    # Warm-up so the first live request is not the slow one.
    model.predict_images([np.full((384, 384, 3), 255, np.uint8)])
    state.update(model=model, device=device.type, loadMs=round((time.perf_counter() - t0) * 1000))


@asynccontextmanager
async def lifespan(_app):
    try:
        load_model()
    except Exception as exc:  # keep serving /health so the UI can explain what is wrong
        state["error"] = f"{type(exc).__name__}: {exc}"
        print("OCSR model failed to load:", state["error"], flush=True)
    yield


app = FastAPI(title="PharmaCraft OCSR", lifespan=lifespan)


def decode(data):
    # IMREAD_COLOR applies the JPEG EXIF orientation, so portrait phone photos stay upright.
    try:
        img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    except cv2.error:  # e.g. more pixels than OPENCV_IO_MAX_IMAGE_PIXELS
        img = None
    if img is None:
        raise HTTPException(status_code=415, detail="The file is not a readable image (use JPEG or PNG).")
    img = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    h, w = img.shape[:2]
    if max(h, w) > MAX_SIDE:
        scale = MAX_SIDE / max(h, w)
        img = cv2.resize(img, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_AREA)
    if min(img.shape[:2]) < 64:
        raise HTTPException(status_code=415, detail="Use a larger crop of one drawing.")
    return img


def png_data_url(img):
    h, w = img.shape[:2]
    if max(h, w) > PREVIEW_SIDE:
        scale = PREVIEW_SIDE / max(h, w)
        img = cv2.resize(img, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".png", cv2.cvtColor(img, cv2.COLOR_RGB2BGR))
    return "data:image/png;base64," + base64.b64encode(buf.tobytes()).decode() if ok else None


# MolScribe still emits a parseable SMILES for photos with no structure in them, but with
# near-zero confidence. On the research photos every correct read scored >= 0.68, and
# wrong ones scored anywhere from 0.0 to 0.85, so the threshold rejects garbage and the
# warning band tells the user to check the drawing.
REJECT_BELOW = 0.3
WARN_BELOW = 0.7


def describe(prediction, pipeline):
    smiles = (prediction or {}).get("smiles") or ""
    confidence = round(float((prediction or {}).get("confidence") or 0), 3)
    mol = Chem.MolFromSmiles(smiles) if smiles else None
    canonical = Chem.MolToSmiles(mol) if mol is not None else None
    reason = None
    if canonical is None:
        reason = "The model output is not a valid structure."
    elif confidence < REJECT_BELOW:
        reason = f"Confidence {confidence:.0%} is too low to trust this read."
    warning = None
    if reason is None:
        if "." in canonical:
            warning = "Several disconnected fragments were read; check the drawing."
        elif confidence < WARN_BELOW:
            warning = "Low confidence; compare the structure with the photo."
    return {
        "pipeline": pipeline,
        "smiles": smiles or None,
        "canonicalSmiles": canonical if reason is None else None,
        "valid": reason is None,
        "reason": reason,
        "warning": warning,
        "atoms": mol.GetNumHeavyAtoms() if mol is not None and reason is None else 0,
        "confidence": confidence,
    }


@app.get("/health")
def health():
    return {
        "status": "ok" if state["model"] else "error",
        "ready": state["model"] is not None,
        "device": state["device"],
        "checkpoint": CHECKPOINT.name,
        "loadMs": state["loadMs"],
        "error": state["error"],
    }


@app.post("/recognize")
async def recognize(request: Request, compare: bool = False, pencil: bool = False):
    if state["model"] is None:
        raise HTTPException(status_code=503, detail="The recognition model is not loaded. " + (state["error"] or ""))
    # Inference takes seconds, so it runs off the event loop and /health keeps answering.
    global pending
    if pending >= MAX_PENDING:
        raise HTTPException(status_code=503, detail="Recognition is busy. Try again in a few seconds.")
    pending += 1
    try:
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > MAX_UPLOAD:
                raise HTTPException(status_code=413, detail="The image is larger than 15 MB.")
            data.extend(chunk)
        if not data:
            raise HTTPException(status_code=400, detail="No image was uploaded.")
        return await run_in_threadpool(run_pipelines, data, compare, pencil)
    finally:
        pending -= 1


def run_pipelines(data, compare, pencil=False):
    photo = decode(data)

    t0 = time.perf_counter()
    prepared = pencil_aware(photo) if pencil else capture_aware(photo)
    prep_ms = (time.perf_counter() - t0) * 1000

    images = [prepared, photo] if compare else [prepared]
    with lock, torch.inference_mode():
        t0 = time.perf_counter()  # model time only, without the wait in the queue
        predictions = state["model"].predict_images(images, return_confidence=True, batch_size=1)
    model_ms = (time.perf_counter() - t0) * 1000

    results = [describe(predictions[0], "pencil" if pencil else "capture")]
    if compare:
        results.append(describe(predictions[1], "raw"))
    return {
        "results": results,
        "preprocessed": png_data_url(prepared),
        "device": state["device"],
        "timing": {"prepMs": round(prep_ms), "modelMs": round(model_ms)},
        "photoSize": list(photo.shape[1::-1]),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    uvicorn.run(app, host=args.host, port=args.port, access_log=False)
