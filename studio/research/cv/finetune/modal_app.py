"""Rented GPU runs (modal.com). Paid by the second; the account has a hard monthly limit.

  modal run modal_app.py::prepare                     weights and PubChem molecules -> Volume
  modal run modal_app.py::pilot                       speed, memory and price before any long run
  modal deploy modal_app.py                           then: python start.py hand_real hand ...
"""
import json
from pathlib import Path

import modal

HERE = Path(__file__).parent
MOLSCRIBE = "git+https://github.com/thomas0809/MolScribe.git@7296a30413eb55436702011efdff78131f66d162"
WEIGHTS_SHA = "6f0df56fa32b5ffc21f8c7f311ef333da522f590bf5622e966c6bcb1f2d9ea1d"
A10_PER_SECOND, CPU_PER_SECOND, GIB_PER_SECOND = 0.000275, 0.0000131, 0.00000222
CORES, MEMORY_GIB = 8, 24

app = modal.App("pharmacraft-finetune")
volume = modal.Volume.from_name("pharmacraft-finetune", create_if_missing=True)
image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("git", "libgl1", "libglib2.0-0", "libxrender1", "libxext6", "unzip")
    .pip_install("torch==2.1.2", "torchvision==0.16.2")
    .pip_install("numpy<2", "opencv-python==4.9.0.80", "opencv-python-headless==4.9.0.80", "rdkit==2023.9.6",
                 "huggingface_hub==0.23.4", "scipy", "pillow", MOLSCRIBE)
    .add_local_file(HERE / "train.py", "/code/finetune/train.py")
    .add_local_file(HERE / "handdrawn.py", "/code/finetune/handdrawn.py")
    .add_local_file(HERE / "split.csv", "/code/finetune/split.csv")
    .add_local_file(HERE.parent / "capture.py", "/code/capture.py")
    .add_local_file(HERE / "../../../engine/catalog.json", "/code/finetune/data/catalog.json")
    .add_local_dir(HERE / "data/fonts", "/code/finetune/data/fonts")
)
gpu = dict(image=image, gpu="A10", cpu=CORES, memory=MEMORY_GIB * 1024, volumes={"/vol": volume})


def price(seconds):
    return round(seconds * (A10_PER_SECOND + CORES * CPU_PER_SECOND + MEMORY_GIB * GIB_PER_SECOND), 3)


def unpack():
    """Copy the data to the container disk: thousands of small reads from a Volume are slow."""
    import subprocess
    import sys

    data = Path("/code/finetune/data")
    subprocess.run(["unzip", "-qo", "/vol/data/drawings.zip", "-d", str(data)], check=True)
    subprocess.run(["unzip", "-qo", "/vol/data/pubchem.zip", "-d", str(data)], check=True)
    found = next(data.rglob("CDK_Depict_*.png")).parent
    if found != data / "DECIMER_HDM_Dataset_Images":
        found.rename(data / "DECIMER_HDM_Dataset_Images")
    sys.path.insert(0, "/code/finetune")


@app.function(image=image, volumes={"/vol": volume}, timeout=1800)
def prepare():
    import hashlib
    import shutil

    from huggingface_hub import hf_hub_download

    for name, target in (("swin_base_char_aux_1m.pth", "base.pth"), ("pubchem.zip", "data/pubchem.zip")):
        place = Path("/vol") / target
        if not place.exists():
            place.parent.mkdir(exist_ok=True)
            shutil.copy(hf_hub_download("yujieq/MolScribe", name), place)
    sha = hashlib.sha256()
    with open("/vol/base.pth", "rb") as file:
        while block := file.read(1 << 22):
            sha.update(block)
    assert sha.hexdigest() == WEIGHTS_SHA, "unexpected checkpoint"
    volume.commit()
    print("ready:", [(str(p), p.stat().st_size) for p in Path("/vol").rglob("*") if p.is_file()])


@app.function(**gpu, timeout=2400)
def pilot():
    import time

    import torch

    begin = time.time()
    unpack()
    import train

    print("unpacked in", round(time.time() - begin), "s;", torch.cuda.get_device_name())
    for batch, remat in ((32, True), (32, False), (64, True)):
        torch.cuda.reset_peak_memory_stats()
        try:
            train.train("hand_real", "/vol/base.pth", f"/tmp/pilot{batch}{remat}", steps=150, batch=batch, remat=remat,
                        workers=15, val_every=10**6, val_limit=64)
        except torch.cuda.OutOfMemoryError:
            print("out of memory")
        print("batch", batch, "remat", remat, "peak GB", round(torch.cuda.max_memory_allocated() / 1e9, 1), flush=True)
        torch.cuda.empty_cache()
    begin_eval = time.time()
    from molscribe import MolScribe
    model = MolScribe("/vol/base.pth", device=torch.device("cuda"), num_workers=8)
    results = train.evaluate(model, train.split_rows("test", "val"))
    Path("/vol/runs/base").mkdir(parents=True, exist_ok=True)
    train.save_csv(results, "/vol/runs/base/predictions.csv")
    volume.commit()
    for name in ("test", "val"):
        print("unchanged model,", name, train.summary([r for r in results if r["split"] == name]))
    print("evaluation", round(time.time() - begin_eval), "s; whole pilot about $", price(time.time() - begin))


@app.function(**gpu, timeout=5 * 3600, max_containers=4)
def run(arm, seed=0, steps=14300, batch=28, lr=1e-4, remat=False):
    import time

    import torch

    begin = time.time()
    unpack()
    import train
    from molscribe import MolScribe

    out = Path(f"/vol/runs/{arm}-s{seed}")
    train.train(arm, "/vol/base.pth", out, steps=steps, batch=batch, lr=lr, seed=seed, workers=15, remat=remat,
                val_every=1300, log_every=100, on_save=volume.commit)
    (out / "last.pth").unlink(missing_ok=True)
    torch.cuda.empty_cache()
    model = MolScribe(str(out / "best.pth"), device=torch.device("cuda"), num_workers=8)
    results = train.evaluate(model, train.split_rows("test", "val"))
    train.save_csv(results, out / "predictions.csv")
    report = {"arm": arm, "seed": seed, "steps": steps, "batch": batch, "lr": lr, "minutes": round((time.time() - begin) / 60, 1),
              "price_usd": price(time.time() - begin),
              **{name: train.summary([r for r in results if r["split"] == name]) for name in ("test", "val")}}
    (out / "report.json").write_text(json.dumps(report, indent=1))
    volume.commit()
    return report
