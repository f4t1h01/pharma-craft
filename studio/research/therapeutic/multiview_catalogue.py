"""Small fixed, synthetic, out-of-library-style diagnostic on the Studio catalogue."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
import torch
from rdkit import Chem
from rdkit.Chem.Draw import rdMolDraw2D

from multiview_rank import ROOT, LiveRanker, canonical
from retrieve import read_drawing, load_model, candidates
from retrieval import tokenize
from graph_data import encode, tag


def draw(smiles, rotated, rng):
    mol = Chem.MolFromSmiles(smiles)
    drawer = rdMolDraw2D.MolDraw2DCairo(224,224)
    opts = drawer.drawOptions()
    opts.padding = .075
    if rotated:
        opts.rotate = float(rng.uniform(-180,180))
        opts.bondLineWidth = 2.1
    else:
        opts.useBWAtomPalette()
        opts.bondLineWidth = 1.6
    drawer.DrawMolecule(mol)
    drawer.FinishDrawing()
    gray = cv2.imdecode(np.frombuffer(drawer.GetDrawingText(),np.uint8),cv2.IMREAD_GRAYSCALE)
    if rotated:
        gray = cv2.GaussianBlur(gray,(5,5),.8).astype(np.float32)
        gray[::17] -= 22
        gray[:,::17] -= 22
        gray = np.clip(gray + rng.normal(0,5,gray.shape),0,255).astype(np.uint8)
    return read_drawing(cv2.resize(gray,(192,192),interpolation=cv2.INTER_AREA))


def summary(scores, names):
    indices = scores.argsort(1,descending=True)
    correct = indices == torch.arange(len(names))[:,None]
    errors = [{"target":names[i],"first":names[int(ix)]} for i,ix in enumerate(indices[:,0]) if i!=ix]
    return dict(top1=int(correct[:,0].sum()),top5=int(correct[:,:5].sum()),errors=errors)


@torch.inference_mode()
def run(path):
    torch.set_num_threads(2)
    catalog = json.loads((ROOT.parents[1]/"engine/catalog.json").read_text())
    by_smiles = {next(iter(candidates([r["ref"]["SMILES"]]))):r["name"] for r in catalog}
    rows = canonical(list(by_smiles))
    assert len(rows)==len(catalog)
    names = [by_smiles[s] for s in rows]
    blocks = set(json.loads((ROOT/"raw/block.json").read_text()))
    excluded = sum(tag(Chem.MolFromSmiles(s)) in blocks for s in rows)
    checkpoint = LiveRanker(path)
    net = checkpoint.net
    old = load_model(ROOT.parent/"cv/landmarks/runs/style-mixed.pt")[0]
    tokens = tokenize(rows).long()
    x,a = [torch.from_numpy(np.stack(t)) for t in zip(*(encode(Chem.MolFromSmiles(s),56) for s in rows))]
    z, g = net.text(tokens), net.structure(x,a)
    combined = torch.nn.functional.normalize(z+g,dim=1)
    old_text = old.text(tokens)
    rng = np.random.default_rng(662)
    report = dict(epoch=checkpoint.epoch,preview=checkpoint.preview,candidates=len(rows),
                  in_exclusion_list=excluded,seed=662)
    for mode in ["clean","rotated_grid"]:
        pixels = torch.cat([draw(s,mode!="clean",rng) for s in rows])
        image = net.image(pixels)
        scores = {"PairNet_mixed":old.image(pixels)@old_text.T,
                  "text":image@z.T,"graph":image@g.T,"joint":image@combined.T}
        report[mode] = {k:summary(v,names) for k,v in scores.items()}
        print(mode, {k:(s["top1"],s["top5"]) for k,s in report[mode].items()})
    return report


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("weights", type=Path)
    args = cli.parse_args()
    report = run(args.weights)
    print("Catalogue rows in exclusion list",report["in_exclusion_list"])
    (args.weights.parent/"catalogue.json").write_text(json.dumps(report,indent=2)+"\n")
