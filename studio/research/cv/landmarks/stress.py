"""Single separate style-shift probe on the same 65 holdout structures."""
import json
import random
from pathlib import Path
import cv2
import numpy as np
from rdkit import Chem
from rdkit.Chem import rdDepictor
from rdkit.Chem.Draw import rdMolDraw2D

root = Path(__file__).resolve().parent


def generate(split="test"):
    records = json.loads((root / "split.json").read_text())["groups"][split]
    rng = random.Random({"train":910,"test":803,"val":1090}[split])
    imgs, refs = [], []
    if split == "train":
        records = records * 2
    tag = "stress" if split == "test" else split + "_perspective"
    for key, smiles in records:
        mol = Chem.MolFromSmiles(smiles)
        rdDepictor.Compute2DCoords(mol)
        draw = rdMolDraw2D.MolDraw2DCairo(192, 192)
        opt = draw.drawOptions()
        opt.useBWAtomPalette()
        opt.rotate = rng.uniform(-25,25)
        opt.bondLineWidth = rng.uniform(1.4,3.1) if split == "train" else 2.6
        opt.baseFontSize = rng.uniform(.55,.94) if split == "train" else 0.8
        opt.padding = .09
        draw.DrawMolecule(mol)
        draw.FinishDrawing()
        image = cv2.imdecode(np.frombuffer(draw.GetDrawingText(),np.uint8),1)
        src = np.float32([[0,0],[191,0],[191,191],[0,191]])
        dest = np.float32([[rng.uniform(10,32),rng.uniform(4,20)],[185,rng.uniform(0,24)],
                            [rng.uniform(150,187),188],[rng.uniform(0,19),rng.uniform(145,185)]])
        mat = cv2.getPerspectiveTransform(src,dest)
        image = cv2.warpPerspective(image,mat,(192,192),borderValue=(255,255,255))
        coords = np.float32([list(draw.GetDrawCoords(a.GetIdx())) for a in mol.GetAtoms()])
        xy = cv2.perspectiveTransform(coords[None],mat)[0]
        atoms = [[float(x),float(y),a.GetSymbol() if a.GetSymbol() in ["C","N","O"] else "X"]
                 for (x,y),a in zip(xy,mol.GetAtoms())]
        bonds = [[b.GetBeginAtomIdx(),b.GetEndAtomIdx()] for b in mol.GetBonds()]
        imgs.append(image)
        refs.append(dict(key=key,atoms=atoms,bonds=bonds,orders=[str(b.GetBondType()).lower() for b in mol.GetBonds()]))
    np.save(root/"data"/(tag+".npy"),np.stack(imgs))
    (root/"data"/(tag+".json")).write_text(json.dumps(refs))


if __name__ == "__main__":
    import sys
    generate(*sys.argv[1:])
