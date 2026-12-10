"""OCSR robustness experiment: frozen MolScribe on simulated phone captures.

Splits (disjoint by InChIKey):
  dev  - 20 ESOL molecules, used only to check and tune the preprocessing pipeline;
  test - 40 PharmaCraft reference drugs + 80 ESOL molecules, run once at the end.
Every molecule is rendered with RDKit, captured under 7 conditions (clean + 5 single
factors + combined) and passed through 3 input pipelines -> 21 predictions per molecule.
Results are appended to a CSV so an interrupted run resumes where it stopped.
"""
import argparse
import csv
import json
import os
import random
import time
import zlib
from pathlib import Path

import cv2
import numpy as np
import torch
from rdkit import Chem, DataStructs, RDLogger
from rdkit.Chem import AllChem, Draw

from capture import CONDITIONS, capture
from preprocess import METHODS

RDLogger.DisableLog("rdApp.*")
HERE = Path(__file__).resolve().parent
FIELDS = ["split", "mol_id", "source", "condition", "method", "target", "prediction", "valid",
          "exact", "exact_graph", "tanimoto", "confidence", "prep_ms", "model_ms"]


def canonical(smiles):
    mol = Chem.MolFromSmiles(smiles) if smiles else None
    return Chem.MolToSmiles(mol) if mol else None


def molecules(catalog, esol):
    drugs = [(f"drug:{d['name']}", "drug", canonical(d["ref"]["SMILES"])) for d in json.load(open(catalog))]
    seen = {Chem.MolToInchiKey(Chem.MolFromSmiles(s)) for _, _, s in drugs}
    pool = []
    with open(esol) as fh:
        for row in csv.DictReader(fh):
            mol = Chem.MolFromSmiles(row["smiles"].strip())
            if mol is None or not 10 <= mol.GetNumHeavyAtoms() <= 40 or "." in row["smiles"]:
                continue
            if not mol.GetRingInfo().NumRings():  # rings make drawings non-trivial
                continue
            key = Chem.MolToInchiKey(mol)
            if key in seen:
                continue
            seen.add(key)
            pool.append((f"esol:{row['Compound ID']}", "esol", Chem.MolToSmiles(mol)))
    random.Random(2026).shuffle(pool)
    return {"dev": pool[:20], "test": drugs + pool[20:100]}


def render(smiles):
    mol = Chem.MolFromSmiles(smiles)
    AllChem.Compute2DCoords(mol)
    return np.array(Draw.MolToImage(mol, size=(420, 420)).convert("RGB"))


def score(target, prediction):
    pred = Chem.MolFromSmiles(prediction) if prediction else None
    if pred is None:
        return 0, 0, 0, 0.0
    ref = Chem.MolFromSmiles(target)
    fp = lambda m: AllChem.GetMorganFingerprintAsBitVect(m, 2, 2048)
    exact = int(Chem.MolToSmiles(pred) == target)
    graph = int(Chem.MolToInchiKey(pred)[:14] == Chem.MolToInchiKey(ref)[:14])
    return 1, exact, graph, round(DataStructs.TanimotoSimilarity(fp(ref), fp(pred)), 4)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", choices=["dev", "test"], required=True)
    ap.add_argument("--catalog", default="data/catalog.json")
    ap.add_argument("--esol", default="data/delaney-processed.csv")
    ap.add_argument("--model", default=os.environ.get("MOLSCRIBE_CKPT", "/models/swin_base_char_aux_1m.pth"))
    ap.add_argument("--out", default="results")
    ap.add_argument("--examples", type=int, default=3)
    args = ap.parse_args()
    torch.set_num_threads(int(os.environ.get("THREADS", "2")))
    from molscribe import MolScribe
    model = MolScribe(args.model, device=torch.device("cpu"))

    out = Path(args.out)
    (out / "examples").mkdir(parents=True, exist_ok=True)
    path = out / f"{args.split}.csv"
    done = set()
    if path.exists():
        done = {(r["mol_id"], r["condition"], r["method"]) for r in csv.DictReader(open(path))}
    fh = open(path, "a", newline="")
    writer = csv.DictWriter(fh, FIELDS)
    if not done:
        writer.writeheader()

    mols = molecules(args.catalog, args.esol)[args.split]
    print(f"{args.split}: {len(mols)} molecules", flush=True)
    for n, (mol_id, source, target) in enumerate(mols):
        if all((mol_id, c, m) in done for c in ("clean",) + CONDITIONS for m in METHODS):
            continue
        clean = render(target)
        jobs = []
        for condition in ("clean",) + CONDITIONS:
            seed = zlib.crc32(f"{mol_id}|{condition}".encode())
            photo = clean if condition == "clean" else capture(clean, condition, seed)
            for method, fn in METHODS.items():
                t0 = time.perf_counter()
                image = fn(photo)
                jobs.append((condition, method, image, (time.perf_counter() - t0) * 1000))
                if n < args.examples:
                    cv2.imwrite(str(out / "examples" / f"{n:02d}_{condition}_{method}.png"),
                                cv2.cvtColor(image, cv2.COLOR_RGB2BGR))
        t0 = time.perf_counter()
        preds = model.predict_images([j[2] for j in jobs], return_confidence=True, batch_size=len(jobs))
        model_ms = (time.perf_counter() - t0) * 1000 / len(jobs)
        for (condition, method, _, prep_ms), pred in zip(jobs, preds):
            valid, exact, graph, tani = score(target, pred.get("smiles"))
            writer.writerow({"split": args.split, "mol_id": mol_id, "source": source,
                             "condition": condition, "method": method, "target": target,
                             "prediction": pred.get("smiles"), "valid": valid, "exact": exact,
                             "exact_graph": graph, "tanimoto": tani,
                             "confidence": round(float(pred.get("confidence", 0) or 0), 4),
                             "prep_ms": round(prep_ms, 2), "model_ms": round(model_ms, 1)})
        fh.flush()
        print(f"[{n + 1}/{len(mols)}] {mol_id} {model_ms:.0f} ms/img", flush=True)


if __name__ == "__main__":
    main()
