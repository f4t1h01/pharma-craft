"""Paired, exploratory robustness check. Uses only validation rows in shuffled order."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
import torch
from rdkit import Chem
from rdkit.Chem.Draw import rdMolDraw2D
from large_data import _render
from retrieval import PairNet, tokenize


def alternate(s, angle):
    d = rdMolDraw2D.MolDraw2DCairo(192,192)
    opts = d.drawOptions()
    opts.bondLineWidth = 2.
    opts.padding = .075
    opts.rotate = angle
    d.DrawMolecule(Chem.MolFromSmiles(s))
    d.FinishDrawing()
    pic = cv2.imdecode(np.frombuffer(d.GetDrawingText(), np.uint8), cv2.IMREAD_GRAYSCALE)
    return cv2.resize(pic, (160,160), interpolation=cv2.INTER_AREA)


@torch.inference_mode()
def evaluate(weights, rows):
    torch.set_num_threads(2)
    ck = torch.load(weights, map_location="cpu", weights_only=True)
    model = PairNet().eval()
    model.load_state_dict(ck["model"])
    text = torch.cat([model.text(tokenize(rows[i:i+64]).long()) for i in range(0,len(rows),64)])
    results = dict(epoch=ck["metrics"]["epoch"], candidates=len(rows), trials={})
    rng = np.random.default_rng(192)
    for style, draw in [("training_style", _render), ("colour_thick", lambda s: alternate(s,0)),
                        ("colour_thick_rotated", lambda s: alternate(s,rng.uniform(-180.,180.)))]:
        pixels = torch.from_numpy(np.stack([draw(s) for s in rows]))
        vec = torch.cat([model.image(1.-batch[:,None].float()/255.) for batch in pixels.split(32)])
        sim = vec@text.T
        score, idx = sim.topk(5,dim=1)
        hit = idx==torch.arange(len(rows))[:,None]
        accepted = score[:,0]>ck["metrics"]["threshold"]
        results["trials"][style] = dict(top1=int(hit[:,0].sum()),top5=int(hit.any(1).sum()),
            accepted=int(accepted.sum()), accepted_correct=int((hit[:,0]&accepted).sum()))
    return results


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("weights",type=Path)
    ap.add_argument("val",type=Path)
    args = ap.parse_args()
    print(json.dumps(evaluate(args.weights,json.loads(args.val.read_text())[:512]),indent=2))
