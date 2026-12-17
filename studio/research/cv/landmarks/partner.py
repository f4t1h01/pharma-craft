"""Run a local MolScribe checkpoint against anonymous PNGs, on CPU.

Only this file and the challenge folder are needed on a MolScribe installation.
python partner.py infer --folder challenge --checkpoint /path/model.pth --output predictions.json
"""
import argparse
import hashlib
import json
import math
from pathlib import Path


def make_challenge(folder):
    """Create a label-free input folder in the exact order of evaluation.samples."""
    import cv2
    from evaluation import samples

    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    if any(folder.iterdir()):
        raise ValueError("Use an empty folder so no private files are shared.")
    manifest = []
    for index, (image, _, _) in enumerate(samples("test")):
        image_id = f"{index:04d}"
        filename = f"{image_id}.png"
        ok, data = cv2.imencode(".png", image)
        if not ok:
            raise RuntimeError(f"Could not encode {filename}")
        (folder / filename).write_bytes(data.tobytes())
        manifest.append(dict(image_id=image_id, file=filename,
                             sha256=hashlib.sha256(data).hexdigest()))
    if len(manifest) != 260:
        raise ValueError(f"Expected 260 images, found {len(manifest)}")
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def _read_rgb(folder, entry):
    import cv2
    import numpy as np

    path = folder / entry["file"]
    png = path.read_bytes()
    if hashlib.sha256(png).hexdigest() != entry["sha256"]:
        raise ValueError(f"Image checksum mismatch: {path}")
    bgr = cv2.imdecode(np.frombuffer(png, dtype=np.uint8), cv2.IMREAD_COLOR)
    if bgr is None:
        raise ValueError(f"Unreadable image: {path}")
    return cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)


def infer(folder, checkpoint, output, batch_size=4, threads=2):
    """Run the installed MolScribe implementation without any project imports."""
    import torch
    from molscribe import MolScribe

    if batch_size < 1 or threads < 1:
        raise ValueError("batch-size and threads must be positive")
    folder, checkpoint, output = map(Path, (folder, checkpoint, output))
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    if len(manifest) != 260 or any(
        r["image_id"] != f"{i:04d}" or r["file"] != f"{i:04d}.png"
        for i, r in enumerate(manifest)
    ):
        raise ValueError("Expected 260 ordered image IDs from 0000 to 0259")
    if not checkpoint.is_file():
        raise FileNotFoundError(checkpoint)
    if output.exists():
        raise FileExistsError(f"Choose a new output path: {output}")
    output.parent.mkdir(exist_ok=True, parents=True)
    torch.set_num_threads(threads)
    model = MolScribe(str(checkpoint), device=torch.device("cpu"))
    rows = []
    for start in range(0, len(manifest), batch_size):
        batch = manifest[start:start + batch_size]
        images = [_read_rgb(folder, entry) for entry in batch]
        preds = model.predict_images(images, return_confidence=True, batch_size=len(batch))
        if len(preds) != len(batch):
            raise RuntimeError(f"Prediction count mismatch at image {start:04d}")
        for entry, pred in zip(batch, preds):
            confidence = float(pred.get("confidence") or 0.0)
            rows.append(dict(image_id=entry["image_id"], smiles=pred.get("smiles") or "",
                             confidence=confidence if math.isfinite(confidence) else 0.0))
        print(f"{len(rows)}/{len(manifest)}", flush=True)
    with output.open("x", encoding="utf-8") as f:
        json.dump(rows, f, indent=2, allow_nan=False)
        f.write("\n")
    return rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("infer", help="Predict all anonymous images with MolScribe on CPU")
    run.add_argument("--folder", required=True, type=Path)
    run.add_argument("--checkpoint", required=True, type=Path)
    run.add_argument("--output", required=True, type=Path)
    run.add_argument("--batch-size", type=int, default=4)
    run.add_argument("--threads", type=int, default=2)
    args = parser.parse_args()
    infer(args.folder, args.checkpoint, args.output, args.batch_size, args.threads)
