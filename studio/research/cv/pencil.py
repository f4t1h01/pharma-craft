"""Input pipeline for pencil drawings on squared or plain notebook paper.

Added after the main experiment and not part of its numbers: preprocess.py stays as
measured. The capture-aware pipeline keeps the printed squares of a notebook page, and
MolScribe then reads the grid as bonds. Here the ruling is removed first.

Run the check on the bundled AI-generated pencil drawings (see pencil.md):
    ocsr/.venv/Scripts/python research/cv/pencil.py        (from studio/)
"""
import cv2
import numpy as np

from preprocess import crop_to_ink, pad_square

SIDE = 900  # stroke and component sizes below are in pixels at this scale
THRESHOLD = 0.45  # share of the darkest strokes; tuned on the six TUNING drawings only
MIN_EXTENT = 18


def pencil(img):
    scale = SIDE / max(img.shape[:2])
    if scale < 1:
        img = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    # Blue ruling reflects blue light and nearly vanishes in the blue channel, while
    # graphite is dark in every channel. Blue ink would fade too, so this is pencil only.
    blue = img[:, :, 2].astype(np.float32)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (41, 41))
    paper = cv2.GaussianBlur(cv2.morphologyEx(blue, cv2.MORPH_CLOSE, kernel), (0, 0), 12)
    dark = cv2.GaussianBlur(np.clip(1 - blue / np.maximum(paper, 1), 0, 1), (0, 0), 1.0)
    top = np.percentile(dark, 99.5)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(
        (dark > THRESHOLD * top).astype(np.uint8), connectivity=8)
    # Keep long marks with a dark core; drop specks and leftover pieces of the ruling.
    peak = np.zeros(count, np.float32)
    np.maximum.at(peak, labels.ravel(), dark.ravel())
    keep = (stats[:, 2:4].max(1) >= MIN_EXTENT) & (peak > (THRESHOLD + 0.1) * top)
    keep[0] = False
    ink = cv2.morphologyEx((keep[labels] * 255).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    clean = 255 - cv2.GaussianBlur(ink, (0, 0), 1.6)
    return cv2.cvtColor(pad_square(crop_to_ink(clean)), cv2.COLOR_GRAY2RGB)


TUNING = {
    "paracetamol": "CC(=O)Nc1ccc(O)cc1",
    "aspirin": "CC(=O)Oc1ccccc1C(=O)O",
    "ibuprofen": "CC(C)Cc1ccc(C(C)C(=O)O)cc1",
    "caffeine": "Cn1c(=O)c2c(ncn2C)n(C)c1=O",
    "nicotinamide": "NC(=O)c1cccnc1",
    "salicylic-acid": "O=C(O)c1ccccc1O",
}
HELD_OUT = {
    "benzocaine": "CCOC(=O)c1ccc(N)cc1",
    "isoniazid": "NNC(=O)c1ccncc1",
    "phenacetin": "CCOc1ccc(NC(C)=O)cc1",
    "mefenamic-acid": "Cc1cccc(Nc2ccccc2C(=O)O)c1C",
    "metronidazole": "Cc1ncc([N+](=O)[O-])n1CCO",
    "theophylline": "Cn1c(=O)c2[nH]cnc2n(C)c1=O",
}


def main():
    import csv
    from pathlib import Path

    import torch
    from molscribe import MolScribe
    from rdkit import Chem, RDLogger

    from preprocess import METHODS

    RDLogger.DisableLog("rdApp.*")
    root = Path(__file__).resolve().parents[2]
    model = MolScribe(str(root / "ocsr/models/swin_base_char_aux_1m.pth"), device=torch.device("cpu"))

    def canonical(smiles):
        mol = Chem.MolFromSmiles(smiles) if smiles else None
        return Chem.MolToSmiles(mol) if mol else None

    rows = []
    for split, group in (("tuning", TUNING), ("held-out", HELD_OUT)):
        for name, truth in group.items():
            path = root / "dist/data/photo-samples" / f"pencil-{name}.jpg"
            photo = cv2.cvtColor(cv2.imread(str(path)), cv2.COLOR_BGR2RGB)
            for method, prepare in {**METHODS, "pencil": pencil}.items():
                read = model.predict_images([prepare(photo)], return_confidence=True)[0]
                smiles = canonical(read["smiles"]) or ""
                rows.append({"split": split, "molecule": name, "method": method,
                             "exact": int(smiles == canonical(truth)),
                             "confidence": round(float(read["confidence"]), 3),
                             "prediction": smiles if len(smiles) < 120 else "(garbage, over 120 characters)"})
    with open(Path(__file__).parent / "results/pencil.csv", "w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, rows[0])
        writer.writeheader()
        writer.writerows(rows)
    for split in ("tuning", "held-out"):
        for method in (*METHODS, "pencil"):
            hits = [r["exact"] for r in rows if r["split"] == split and r["method"] == method]
            print(f"{split:9}{method:9}{sum(hits)}/{len(hits)}")


if __name__ == "__main__":
    main()
