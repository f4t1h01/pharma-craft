"""Same-origin local application and API. Run with python engine/server.py."""
import argparse
import json
import time
from functools import lru_cache
from pathlib import Path

import uvicorn
from fastapi import HTTPException, Request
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


app.mount("/", StaticFiles(directory=BASE.parent / "dist", html=True), name="workbench")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    uvicorn.run(app, host=args.host, port=args.port, access_log=False)
