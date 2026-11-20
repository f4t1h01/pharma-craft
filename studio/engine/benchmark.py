"""Real, sequential loopback HTTP benchmark. Each cold phase starts a fresh engine."""
import argparse
import hashlib
import http.client
import json
import math
import os
import platform
import random
import socket
import statistics
import subprocess
import sys
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from rdkit import rdBase

BASE = Path(__file__).resolve().parent


def stat(key):
    if sys.platform != "darwin":
        return None
    result = subprocess.run(["sysctl", "-n", key], text=True, capture_output=True, check=False)
    return result.stdout.strip() or None


@contextmanager
def fresh_server():
    with socket.socket() as candidate:
        candidate.bind(("127.0.0.1", 0))
        port = candidate.getsockname()[1]
    process = subprocess.Popen([sys.executable, str(BASE / "server.py"), "--port", str(port)],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=35)
    try:
        for _ in range(300):
            if process.poll() is not None:
                raise RuntimeError("Engine exited before serving the benchmark.")
            try:
                conn.request("GET", "/api/health")
                response = conn.getresponse()
                response.read()
                if response.status == 200:
                    break
            except OSError:
                conn.close()
            time.sleep(0.05)
        else:
            raise RuntimeError("Engine startup timed out.")
        yield conn
    finally:
        conn.close()
        process.terminate()
        process.wait(timeout=15)


def timed(conn, endpoint, body):
    payload = json.dumps(body)
    start = time.perf_counter_ns()
    conn.request("POST", "/api/" + endpoint, payload, {"Content-Type": "application/json"})
    response = conn.getresponse()
    result = response.read()
    duration = (time.perf_counter_ns() - start) / 1e6
    parsed = json.loads(result)
    if response.status != 200 or not ("formula" in parsed or "similarity" in parsed):
        raise RuntimeError(f"Failed {endpoint}: {response.status} {result[:100]}")
    return duration


def summary(values):
    ordered = sorted(values)
    return dict(n=len(values), medianMs=round(statistics.median(values), 3),
                p95Ms=round(ordered[math.ceil(.95 * len(values)) - 1], 3),
                maxMs=round(max(values), 3))


def main(count):
    if count < 1:
        raise SystemExit("Use at least one request per endpoint.")
    file = BASE.parent / "dist/data/drugs.js"
    data = json.loads(file.read_text().removeprefix("window.PHARMA_DATA=").strip().removesuffix(";"))
    drugs, variants = data["drugs"], data["variants"]
    pairs = [(source["smiles"], variant["smiles"]) for variant in variants
             for source in drugs if source["id"] == variant["sourceId"]]
    smiles = sorted({s for pair in pairs for s in pair})
    rng = random.Random(2026)
    rng.shuffle(smiles)
    with fresh_server() as conn:
        cold_analyze = [timed(conn, "analyze", {"smiles": s}) for s in smiles]
    # Skip duplicate structures so that both molecules are fresh for every cold pair.
    seen = set()
    with fresh_server() as conn:
        cold_compare = []
        for a, b in pairs:
            if {a, b}.isdisjoint(seen):
                cold_compare.append(timed(conn, "compare", dict(original=a, modified=b)))
                seen.update((a, b))
    with fresh_server() as conn:
        for s in smiles:
            timed(conn, "analyze", {"smiles": s})
        warm_analyze, warm_compare = [], []
        for _ in range(count):
            warm_analyze.append(timed(conn, "analyze", {"smiles": rng.choice(smiles)}))
            a, b = rng.choice(pairs)
            warm_compare.append(timed(conn, "compare", dict(original=a, modified=b)))
    return {
        "measuredUtc": datetime.now(timezone.utc).isoformat(), "rdkitVersion": rdBase.rdkitVersion,
        "python": platform.python_version(), "platform": platform.platform(),
        "cpu": stat("machdep.cpu.brand_string") or platform.machine(),
        "logicalCpus": os.cpu_count(), "physicalMemoryBytes": stat("hw.memsize"),
        "memoryLimitApplied": False, "workers": 1, "concurrency": 1, "transport": "loopback HTTP/1.1",
        "catalogSha256": hashlib.sha256(file.read_bytes()).hexdigest(),
        "scope": "Full response through FastAPI including validation, rendering, 3D, JSON and HTTP; fresh process per cold phase; repeated canonical structures cached in warm phase.",
        "cold": {"analyze": summary(cold_analyze), "compare": summary(cold_compare)},
        "warm": {"analyze": summary(warm_analyze), "compare": summary(warm_compare)},
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--count", type=int, default=1000, help="Warm HTTP requests per endpoint")
    parser.add_argument("--output", type=Path, help="Optional location for the JSON report")
    args = parser.parse_args()
    report = json.dumps(main(args.count), indent=2)
    print(report)
    if args.output:
        args.output.write_text(report + "\n")
