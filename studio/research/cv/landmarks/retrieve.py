"""Score a diagram against canonicalized candidate SMILES on CPU."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
import torch
from rdkit import Chem
from rdkit.Chem import rdMolDescriptors
from retrieval import ELEMENTS, PairNet, tokenize




def paper(gray):
    """Estimate paper tone and remove faint ruled lines before cropping."""
    g = gray.astype(np.float32)
    background = cv2.morphologyEx(g,cv2.MORPH_CLOSE,np.ones((11,11),np.uint8))
    background = cv2.GaussianBlur(background,(0,0),3.)
    ink = np.clip(1-g/np.maximum(background,1.),0.,1.)
    ink = np.maximum(0.,ink-np.median(ink,axis=0,keepdims=True))
    ink = np.maximum(0.,ink-np.median(ink,axis=1,keepdims=True))
    ink = np.clip((ink-.055)*1.10,0.,1.)
    return np.rint(255*(1-ink)).astype(np.uint8)


def read_drawing(path):
    raw = path if isinstance(path,np.ndarray) else cv2.imread(str(path), cv2.IMREAD_UNCHANGED)
    if raw is None or raw.dtype != np.uint8:
        raise ValueError("Use an 8-bit PNG or JPEG")
    if raw.ndim == 3:
        gray = cv2.cvtColor(raw[:, :, :3], cv2.COLOR_BGR2GRAY)
        if raw.shape[2] == 4:
            gray = 255 - (255 - gray) * (raw[:, :, 3].astype(np.float32) / 255.)
    else:
        gray = raw
    gray = paper(gray)
    y, x = np.where(gray < 200)
    if len(x) < 5:
        raise ValueError("No dark drawing found")
    crop = gray[y.min():y.max()+1, x.min():x.max()+1]
    h, w = crop.shape
    r = 142 / max(h, w)
    h, w = max(1, round(h*r)), max(1, round(w*r))
    canvas = np.full((160, 160), 255, dtype=np.float32)
    y0, x0 = (160-h)//2, (160-w)//2
    canvas[y0:y0+h, x0:x0+w] = cv2.resize(crop, (w,h), interpolation=cv2.INTER_AREA)
    return torch.from_numpy(1.-canvas/255.)[None, None]


def candidates(strings, formula=None):
    unique = {}
    for s in strings:
        if not s.strip():
            continue
        mol = Chem.MolFromSmiles(s.strip())
        if not mol or not mol.GetNumAtoms() or "." in s:
            raise ValueError(f"Expected single-component SMILES: {s}")
        key = Chem.MolToSmiles(mol, canonical=True, isomericSmiles=False)
        label = rdMolDescriptors.CalcMolFormula(Chem.MolFromSmiles(key))
        if not formula or formula == label:
            unique[key] = label
    return unique


def load_model(weights):
    ck = torch.load(weights, map_location="cpu", weights_only=True)
    model = PairNet().eval()
    model.load_state_dict(ck["model"])
    return model, ck["metrics"]


@torch.inference_mode()
def predict(weights, image, library):
    model,settings = weights if isinstance(weights,tuple) else load_model(weights)
    embedding = model.image(read_drawing(image))
    scores = model.elements(embedding*14).sigmoid()[0].tolist()
    elements = {e: dict(score=round(s,5), detected=s >= settings["elements"][e]["threshold"],
                        validation_support=settings["elements"][e]["support"])
                for e,s in zip(ELEMENTS,scores)}
    ranked = []
    strings = list(library)
    for i in range(0,len(strings),64):
        group = strings[i:i+64]
        sim = model.text(tokenize(group).long()) @ embedding.T
        ranked.extend(dict(smiles=s, formula=library[s], cosine=v)
                      for s,v in zip(group,sim[:,0].tolist()))
    ranked.sort(key=lambda row: -row["cosine"])
    cutoff = settings["threshold"]
    return dict(epoch=settings["epoch"], elements=elements, count=len(library),
                threshold=cutoff, above_threshold=bool(ranked and ranked[0]["cosine"]>cutoff),
                top5=ranked[:5])


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("weights", type=Path)
    ap.add_argument("image", type=Path)
    ap.add_argument("--smiles", action="append", default=[])
    ap.add_argument("--file", type=Path, help="One SMILES per line")
    ap.add_argument("--formula", help="Limit candidates to exact RDKit formula")
    args = ap.parse_args()
    torch.set_num_threads(2)
    rows = list(args.smiles)
    if args.file:
        rows.extend(args.file.read_text().splitlines())
    print(json.dumps(predict(args.weights, args.image, candidates(rows,args.formula)),indent=2))
