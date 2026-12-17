"""Vector supervision from the local ESOL table. Does not need PyTorch or MolScribe."""
import csv
import json
import random
from pathlib import Path

import cv2
import numpy as np
from rdkit import Chem, rdBase
from rdkit.Chem import rdDepictor
from rdkit.Chem.Draw import rdMolDraw2D

ROOT = Path(__file__).resolve().parent
BASE = ROOT.parents[2]
SIZE = 192
DATA = ROOT / "data"


def split():
    # Reproduce the original run.py order before excluding ALL old development/test groups.
    drugs = json.loads((BASE / "engine/catalog.json").read_text())
    seen = {Chem.MolToInchiKey(Chem.MolFromSmiles(d["ref"]["SMILES"])) for d in drugs}
    pool = []
    with (BASE / "research/solubility/delaney-processed.csv").open() as f:
        for row in csv.DictReader(f):
            s = row["smiles"].strip()
            m = Chem.MolFromSmiles(s)
            if not m or not 10 <= m.GetNumHeavyAtoms() <= 40 or "." in s or not m.GetRingInfo().NumRings():
                continue
            key = Chem.MolToInchiKey(m)
            if key not in seen:
                seen.add(key)
                pool.append((key, Chem.MolToSmiles(m)))
    random.Random(2026).shuffle(pool)
    blocked = {k[:14] for k, _ in pool[:100]}
    for d in drugs:
        blocked.add(Chem.MolToInchiKey(Chem.MolFromSmiles(d["ref"]["SMILES"]))[:14])
    for file in ["dev.csv", "test.csv"]:
        with (ROOT.parent / "results" / file).open() as f:
            smiles = {row["target"] for row in csv.DictReader(f)}
        assert all(Chem.MolToInchiKey(Chem.MolFromSmiles(s))[:14] in blocked for s in smiles)
    groups = {k[:14]: s for k, s in pool if k[:14] not in blocked}
    items = sorted(groups.items())
    random.Random(9281).shuffle(items)
    assert len(items) == 530, "Dataset or RDKit changed. Review split before running."
    parts = {"train": items[:400], "val": items[400:465], "test": items[465:]}
    demo = [(d["name"], d["ref"]["SMILES"]) for d in drugs if d["id"] in {"aspirin","ibuprofen","paracetamol"}]
    return parts, demo


def render(smi, rng=None):
    mol = Chem.MolFromSmiles(smi)
    rdDepictor.Compute2DCoords(mol)
    d = rdMolDraw2D.MolDraw2DCairo(SIZE, SIZE)
    opt = d.drawOptions()
    opt.padding = 0.08 if rng is None else rng.uniform(0.05, 0.13)
    opt.bondLineWidth = 1.6 if rng is None else rng.uniform(1.15, 2.0)
    if rng is not None:
        opt.rotate = rng.uniform(-180, 180)
        if rng.random() < 0.35:
            opt.useBWAtomPalette()
    d.DrawMolecule(mol)
    d.FinishDrawing()
    im = cv2.imdecode(np.frombuffer(d.GetDrawingText(), np.uint8), cv2.IMREAD_COLOR)
    atoms = []
    for a in mol.GetAtoms():
        pt = d.GetDrawCoords(a.GetIdx())
        e = a.GetSymbol()
        atoms.append([round(pt.x, 3), round(pt.y, 3), e if e in ("C", "N", "O") else "X"])
    bonds = [[b.GetBeginAtomIdx(), b.GetEndAtomIdx()] for b in mol.GetBonds()]
    return im, {"atoms": atoms, "bonds": bonds, "orders": [str(b.GetBondType()).lower() for b in mol.GetBonds()]}


def make():
    DATA.mkdir(exist_ok=True)
    parts, demo = split()
    manifest = {"rdkit": rdBase.rdkitVersion, "groups": parts}
    (ROOT / "split.json").write_text(json.dumps(manifest, indent=1))
    rng = random.Random(397)
    for name, items in [*parts.items(), ("demo", demo)]:
        images, refs = [], []
        for key, smi in items:
            for i in range(4 if name == "train" else 1):
                img, ref = render(smi, rng if i else None)
                images.append(img)
                refs.append(dict(ref, key=key))
        np.save(DATA / (name + ".npy"), np.stack(images))
        (DATA / (name + ".json")).write_text(json.dumps(refs))
        print(name, len(items), len(images), flush=True)


if __name__ == "__main__":
    make()
