"""Read the hand-drawn set with the unchanged MolScribe checkpoint (CPU, resumable).

Run from studio/:  ocsr/.venv/Scripts/python research/cv/finetune/baseline.py [--limit N]
"""
import argparse
import csv
from pathlib import Path

import cv2
import torch
from molscribe import MolScribe
from rdkit import Chem, RDLogger

RDLogger.DisableLog("rdApp.*")
HERE = Path(__file__).parent
ROOT = HERE.parents[2]
ORDER = ["test", "val", "unknown", "train"]


def canonical(smiles, stereo=True):
    mol = Chem.MolFromSmiles(smiles) if smiles else None
    return Chem.MolToSmiles(mol, isomericSmiles=stereo) if mol else None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int)
    parser.add_argument("--checkpoint", default=str(ROOT / "ocsr/models/swin_base_char_aux_1m.pth"))
    parser.add_argument("--out", default=str(HERE / "runs/baseline.csv"))
    args = parser.parse_args()
    out = Path(args.out)
    out.parent.mkdir(exist_ok=True)
    done = {r["id"] for r in csv.DictReader(open(out, encoding="utf-8"))} if out.exists() else set()
    items = sorted(csv.DictReader(open(HERE / "split.csv", encoding="utf-8")), key=lambda i: ORDER.index(i["split"]))
    items = [i for i in items if i["id"] not in done][: args.limit]
    model = MolScribe(args.checkpoint, device=torch.device("cpu"))
    with open(out, "a", newline="", encoding="utf-8") as file:
        writer = csv.writer(file)
        if not done:
            writer.writerow(["id", "split", "exact", "exact_no_stereo", "valid", "confidence", "prediction"])
        for item in items:
            image = cv2.imread(str(HERE / "data/DECIMER_HDM_Dataset_Images" / f"{item['id']}.png"))
            read = model.predict_images([cv2.cvtColor(image, cv2.COLOR_BGR2RGB)], return_confidence=True)[0]
            guess, flat = canonical(read["smiles"]), canonical(read["smiles"], False)
            writer.writerow([item["id"], item["split"], int(guess is not None and guess == canonical(item["smiles"])),
                             int(flat is not None and flat == canonical(item["smiles"], False)),
                             int(guess is not None), round(float(read["confidence"]), 4), read["smiles"][:500]])
            file.flush()


if __name__ == "__main__":
    main()
