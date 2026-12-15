"""Same-origin local application and API. Run with python engine/server.py."""
import argparse
import json
import os
import time
import urllib.error
import urllib.request
from functools import lru_cache
from pathlib import Path

import uvicorn
from fastapi import HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from rdkit import Chem, rdBase

from chem_engine.main import app
from chem_engine.models import MoleculeRequest
from science import analyze, compare, validated_molecule
from telemetry import Telemetry

BASE = Path(__file__).resolve().parent
CATALOG = json.loads((BASE / "catalog.json").read_text())
app.title = "PharmaCraft"
app.version = "1.0.0"


@lru_cache(maxsize=256)
def cached_analysis(canonical_smiles):
    return analyze(canonical_smiles)


class PairRequest(BaseModel):
    original: str = Field(min_length=1, max_length=2000)
    modified: str = Field(min_length=1, max_length=2000)


def lookup(smiles):
    try:
        canonical = Chem.MolToSmiles(validated_molecule(smiles))
        return cached_analysis(canonical)
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc) or "Unsupported molecule.") from exc


TELEMETRY = Telemetry()


@app.middleware("http")
async def record_latency(request: Request, call_next):
    start = time.perf_counter()
    status = 500
    try:
        response = await call_next(request)
        status = response.status_code
        return response
    finally:
        if request.url.path != "/api/telemetry":
            TELEMETRY.record(request.url.path, status, (time.perf_counter() - start) * 1000)


@app.get("/api/telemetry")
def telemetry():
    cache = cached_analysis.cache_info()
    return TELEMETRY.snapshot() | {
        "cache": {"hits": cache.hits, "misses": cache.misses, "size": cache.currsize,
                  "maxSize": cache.maxsize},
    }


@app.get("/api/health")
def health():
    return {"status": "ok", "rdkitVersion": rdBase.rdkitVersion}


@app.get("/api/library")
def library():
    return [{"id": s["id"], "name": s["name"], "category": s["category"],
             "cid": s["ref"]["CID"], "smiles": s["ref"]["SMILES"],
             "sourceUrl": s["sourceUrl"]} for s in CATALOG]


@app.post("/api/analyze")
def analyze_structure(request: MoleculeRequest):
    return lookup(request.smiles)


@app.post("/api/compare")
def compare_structures(request: PairRequest):
    return compare(lookup(request.original), lookup(request.modified))


# Photo recognition runs in a separate process (ocsr/service.py, its own Python 3.10
# environment for MolScribe). The engine only forwards, so it needs no ML dependencies.
OCSR_URL = os.environ.get("OCSR_URL", "http://127.0.0.1:8766").rstrip("/")
OCSR_DOWN = "Photo recognition is not available right now."  # start it: see ocsr/README.md


def ocsr_call(path, body=None, content_type="application/octet-stream", timeout=120):
    req = urllib.request.Request(OCSR_URL + path, data=body, method="POST" if body is not None else "GET",
                                 headers={"Content-Type": content_type} if body is not None else {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as exc:
        try:
            detail = json.loads(exc.read()).get("detail")
        except (ValueError, AttributeError):
            detail = None
        raise HTTPException(status_code=exc.code, detail=detail or "Recognition failed.") from exc
    except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
        raise HTTPException(status_code=503, detail=OCSR_DOWN) from exc


@app.get("/api/recognize/status")
async def recognize_status():
    return await run_in_threadpool(ocsr_call, "/health", None, "", 5)


@app.post("/api/recognize")
async def recognize_photo(request: Request, compare: bool = False, pencil: bool = False):
    body = await request.body()
    if not body:
        raise HTTPException(status_code=400, detail="No image was uploaded.")
    if len(body) > 15 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="The image is larger than 15 MB.")
    query = f"?compare={str(compare).lower()}&pencil={str(pencil).lower()}"
    return await run_in_threadpool(ocsr_call, "/recognize" + query, body,
                                   request.headers.get("content-type") or "application/octet-stream")


app.mount("/", StaticFiles(directory=BASE.parent / "dist", html=True), name="workbench")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    uvicorn.run(app, host=args.host, port=args.port, access_log=False)
