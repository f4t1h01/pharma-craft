"""Measure type recognition separately from geometric localization."""
import json
import torch
import numpy as np
from model import ROOT, load, distort
from predict import extract, restore
from evaluation import infer, compare, metrics, samples
from bond_metrics import score_graph, summarize


def evaluate():
    torch.set_num_threads(2)
    out = ROOT/"runs/modal/ordered"
    model = restore(out)
    params = json.loads((out/"thresholds.json").read_text())
    cases = {"esol": list(samples("test"))}
    cases["tilt"] = list(zip(*load("stress")))
    images,refs = load("external")
    rng = np.random.default_rng(3765)
    cases["freesolv"] = [(distort(im,"mixed",rng),r) for im,r in zip(images,refs)]
    stats = {}
    for k,data in cases.items():
        maps = infer(model,data)
        predictions = [extract(h,params["atom_min"],params["bond_min"]) for h in maps]
        results = [score_graph(p,sample[1]) for p,sample in zip(predictions,data)]
        s = summarize(results)
        s["localization"] = metrics([compare(p,sample[1]) for p,sample in zip(predictions,data)])
        stats[k] = s
        print(k,s,flush=True)
        records = [dict(key=sample[1]["key"],condition=sample[2] if len(sample)>2 else k,
                        prediction=p,reference=sample[1],scores=scores)
                   for p,sample,scores in zip(predictions,data,results)]
        (out/(k+"_predictions.json")).write_text(json.dumps(records))
    (out/"scores.json").write_text(json.dumps(stats,indent=2))


if __name__ == "__main__":
    evaluate()
