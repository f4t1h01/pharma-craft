"""Prespecified paired ablation on unseen molecules with synthetic distortion."""
import json
import numpy as np
import torch
from model import ROOT, load, distort
from predict import restore, extract
from evaluation import compare, infer, metrics, untyped
from baseline import baseline

torch.set_num_threads(2)
folder = ROOT/"runs"/"modal"
ims, refs = load("external")
rng = np.random.default_rng(3765)
data = [(distort(im, "mixed", rng), r) for im,r in zip(ims,refs)]
result = {}
rows = {}
for variant in ("standard","perspective"):
    model = restore(folder/variant)
    heat = infer(model,data)
    params = json.loads((folder/variant/"thresholds.json").read_text())
    rows[variant] = np.stack([compare(extract(h,params["atom_min"],params["bond_min"]),r)
                              for h,r in zip(heat,refs)])
    result[variant] = metrics(rows[variant])
rows["opencv"] = np.stack([compare(baseline(im,params["strength"]),r) for im,r in data])
result["opencv"] = untyped(metrics(rows["opencv"]))
changes = rows["perspective"][:,8]-rows["standard"][:,8]
result["coarse_graph_changes"] = {"gains":int((changes>0).sum()),"losses":int((changes<0).sum())}
result["ids"] = [r["source_id"] for r in refs]
print({k:v for k,v in result.items() if k!="ids"})
(folder/"external.json").write_text(json.dumps(result,indent=2))
