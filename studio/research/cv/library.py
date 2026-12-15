"""Build visual templates or benchmark the actual browser matcher on seeded captures."""
import argparse
import csv
import json
import subprocess
import zlib
from pathlib import Path

import numpy as np
from rdkit import Chem
from rdkit.Chem import AllChem, Draw

HERE = Path(__file__).resolve().parent
STUDIO = HERE.parents[1]
catalog = json.loads((STUDIO / "engine/catalog.json").read_text())
parser = argparse.ArgumentParser()
parser.add_argument("--evaluate", action="store_true")
args = parser.parse_args()


def render(smiles):
    mol = Chem.MolFromSmiles(smiles)
    AllChem.Compute2DCoords(mol)
    return np.array(Draw.MolToImage(mol, size=(420, 420)).convert("RGB"))


def examples():
    if not args.evaluate:
        for item in catalog:
            yield item["id"], "template", render(Chem.MolToSmiles(Chem.MolFromSmiles(item["ref"]["SMILES"])))
        return
    from capture import CONDITIONS, capture
    import cv2

    ids = {"drug:" + item["name"]: item["id"] for item in catalog}
    with (HERE / "results/test.csv").open() as f:
        targets = {r["mol_id"]: r["target"] for r in csv.DictReader(f)}
    assert len(targets) == 120 and ids.keys() <= targets.keys()
    for name, target in targets.items():
        clean = render(target)
        yield ids.get(name), "clean", clean
        for condition in CONDITIONS:
            seed = zlib.crc32(f"lite-v2|{name}|{condition}".encode())
            image = capture(clean, condition, seed)
            yield ids.get(name), condition, cv2.resize(image, (512, 512), interpolation=cv2.INTER_AREA)


proc = subprocess.Popen(["node", HERE / "library.mjs", *(["--evaluate"] if args.evaluate else [])],
                        stdin=subprocess.PIPE, text=True)
with proc.stdin as stream:
    for ident, condition, img in examples():
        gray = np.rint(img @ np.array([.299, .587, .114], dtype=np.float32)).astype(np.uint8)
        print(json.dumps([ident, condition, gray.shape[1], gray.shape[0], gray.tobytes().hex()]), file=stream)
raise SystemExit(proc.wait())
