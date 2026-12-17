"""Run the six fixed-threshold models on matched views with three random seeds."""
import json
import torch
import numpy as np
from model import ROOT, load, distort
from evaluation import infer,samples
from predict import restore,extract
from bond_metrics import score_graph,summarize


def main():
    torch.set_num_threads(2)
    base=ROOT/"runs/modal"
    # Keep the decoding rule fixed for the rare-case comparison.
    cfg=json.loads((base/"ordered/thresholds.json").read_text())
    all_views={"esol":list(samples("test")),"tilt":list(zip(*load("stress")))}
    ims,rs=load("external")
    rng=np.random.default_rng(3765)
    all_views["external"]=[(distort(im,"mixed",rng),r) for im,r in zip(ims,rs)]
    history={}
    for suffix in ("","-2281","-3797"):
        for variant in ("ordered","balanced"):
            name=variant+suffix
            model=restore(base/name)
            history[name]={}
            for case,views in all_views.items():
                heat=infer(model,views)
                rows=[score_graph(extract(h,cfg["atom_min"],cfg["bond_min"]),v[1]) for h,v in zip(heat,views)]
                history[name][case]=summarize(rows)
                m=history[name][case]
                print(name,case,m["full_ordered_graph"],m["order_micro_f1"],m["per_class"]["triple"],flush=True)
    (base/"repeats.json").write_text(json.dumps(history,indent=2))


if __name__=="__main__":
    main()
