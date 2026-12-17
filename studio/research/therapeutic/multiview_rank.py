"""Rank a local SMILES shortlist after downloading the selected checkpoint."""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageOps
from rdkit import Chem

from graph_data import encode

ROOT = Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parent/"cv/landmarks"))
from multiview import MultiView
from retrieval import tokenize


def canonical(strings):
    rows = []
    for s in strings:
        mol = Chem.MolFromSmiles(s)
        if mol is None or "." in s or mol.GetNumAtoms()>56 or not 7 <= mol.GetNumHeavyAtoms() <= 55:
            raise ValueError("Expected a single valid 7–55 heavy atom molecule in the ZINC training range")
        key = Chem.MolToSmiles(mol, isomericSmiles=False)
        if len(key)>160:
            raise ValueError("SMILES exceeds 160 characters")
        if key not in rows:
            rows.append(key)
    return rows


def pixels(path):
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im).convert("RGBA")
        canvas = Image.new("RGBA",im.size,"white")
        canvas.alpha_composite(im)
        tile = ImageOps.pad(canvas.convert("L"),(160,160),color=255)
        return 1-torch.from_numpy(np.array(tile))[None,None].float()/255


@torch.inference_mode()
def rank(net, image, rows):
    net.eval()
    v = net.image(image)
    results = []
    for start in range(0,len(rows),64):
        batch = rows[start:start+64]
        graphs = [encode(Chem.MolFromSmiles(s),56) for s in batch]
        x,a = [torch.from_numpy(np.stack(values)) for values in zip(*graphs)]
        graph = net.structure(x,a)
        text = net.text(tokenize(batch).long())
        joint = torch.nn.functional.normalize(graph+text,dim=1)
        similarities = torch.stack([joint@v.T,text@v.T,graph@v.T],dim=1).squeeze(-1)
        for s,(score,smiles_score,graph_score) in zip(batch,similarities.tolist()):
            results.append(dict(smiles=s,cosine=score,text=smiles_score,graph=graph_score))
    return sorted(results,key=lambda r:-r["cosine"])


class LiveRanker:
    def __init__(self, weights):
        checkpoint = torch.load(weights, map_location="cpu", weights_only=True)
        self.net = MultiView().eval()
        self.net.load_state_dict(checkpoint["model"])
        self.epoch = checkpoint["selected"]["epoch"]
        self.preview = weights.parent.name == "preview"

    def predict(self, image, pool):
        rows = canonical(list(pool))
        ranked = rank(self.net,image,rows)
        return dict(variant="MultiView", preview=self.preview, epoch=self.epoch,
                    count=len(rows), top5=ranked[:5], elements={})


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("drawing", type=Path)
    cli.add_argument("shortlist",type=Path,help="One SMILES per line")
    cli.add_argument("--weights",type=Path,default=ROOT/"raw/multiview-v1/best.pt")
    args = cli.parse_args()
    if not args.weights.is_file():
        cli.error("No selected weights. After training run multiview_status.py --download.")
    torch.set_num_threads(2)
    model = MultiView()
    model.load_state_dict(torch.load(args.weights,map_location="cpu",weights_only=True)["model"])
    rows = canonical([s.strip() for s in args.shortlist.read_text().splitlines() if s.strip()])
    if not rows:
        cli.error("Empty shortlist")
    print(json.dumps(dict(scope="Relative image similarity only. The correct drawing may be missing.",
                          candidates=len(rows),results=rank(model,pixels(args.drawing),rows)[:5]),indent=2))
