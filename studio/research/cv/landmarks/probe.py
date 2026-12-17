"""Evaluate monochrome, thick-stroke, perspective-warped drawings with frozen settings."""
import json
from pathlib import Path
import argparse
import torch
from baseline import baseline
from evaluation import infer, compare, metrics
from model import ROOT, load
from predict import restore, extract


def probe(folder):
    pars = json.loads((folder/"thresholds.json").read_text())
    ims, refs = load("stress")
    maps = infer(restore(folder), list(zip(ims,refs)))
    learned = [compare(extract(h,pars["atom_min"],pars["bond_min"]),r) for h,r in zip(maps,refs)]
    control = [compare(baseline(im,pars["strength"]),r) for im,r in zip(ims,refs)]
    out = dict(model=metrics(learned),baseline=metrics(control))
    out["baseline"].pop("typed_atom_f1")
    out["baseline"].pop("full_coarse_graph")
    print(out)
    (folder/"stress.json").write_text(json.dumps(out,indent=2))


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--folder",type=Path,default=ROOT/"runs"/"pilot")
    torch.set_num_threads(2)
    probe(parser.parse_args().folder)
