"""One-to-one spatial micro-F1, undirected edge F1 and strict coarse graph match."""
import argparse
import json
from pathlib import Path
import numpy as np
import torch
from model import CASES, ROOT, load, distort
from predict import extract, predict, restore


def compare(pred, ref):
    a, b = pred["atoms"], ref["atoms"]
    # One-to-one matching, nearest pairs first, fixed four-pixel tolerance.
    matched = {}
    used = set()
    if a:
        x = np.asarray([p[:2] for p in a])
        y = np.asarray([p[:2] for p in b])
        d = np.linalg.norm(x[:,None]-y[None], axis=2)
        for _, i,j in sorted((d[i,j],i,j) for i,j in zip(*np.where(d <= 4.))):
            if i not in matched and j not in used:
                matched[i] = j
                used.add(j)
    correct = sum(a[i][2] == b[j][2] for i,j in matched.items())
    links = {tuple(sorted((matched[i],matched[j]))) for i,j in pred["bonds"]
             if i in matched and j in matched}
    edges = {tuple(sorted(p)) for p in ref["bonds"]}
    good = len(links & edges)
    exact = int(len(matched)==len(a)==len(b) and good==len(pred["bonds"])==len(edges))
    return np.array([len(matched),len(a),len(b),correct,good,len(pred["bonds"]),len(edges),
                     exact, int(exact and correct==len(b)),1], dtype=int)


def metrics(rows):
    n,p,g,t,e,q,h,ex,typed,total = np.sum(rows,axis=0).tolist()
    return dict(images=total, atoms=g, predicted_atoms=p, correct_atoms=n, edges=h,
                predicted_edges=q, correct_edges=e, atom_f1=round(2*n/(p+g),4),
                typed_atom_f1=round(2*t/(p+g),4), edge_f1=round(2*e/(q+h),4),
                full_connectivity=ex, full_coarse_graph=typed)


def samples(split):
    ims, refs = load(split)
    rng = np.random.default_rng({"val":611,"test":8205,"demo":81}[split])
    for image, ref in zip(ims,refs):
        for c in CASES:
            yield distort(image,c,rng), ref, c


def infer(model, items):
    return np.concatenate([predict(model,[s[0] for s in items[i:i+16]])
                           for i in range(0,len(items),16)])


def report(rows):
    return {"all":metrics(rows), **{c:metrics(rows[k::4]) for k,c in enumerate(CASES)}}


def quality(rows):
    result = metrics(rows)
    return result["atom_f1"] + result["edge_f1"]


def untyped(row):
    return {k:v for k,v in row.items() if k not in ("typed_atom_f1","full_coarse_graph")}


def tune(folder, with_baseline=True):
    data = list(samples("val"))
    heat = infer(restore(folder), data)
    trials = []
    for a in (.22,.32,.42,.52,.62):
        for b in (.20,.30,.40,.50,.60):
            rows = [compare(extract(h,a,b),r) for h,(_,r,_) in zip(heat,data)]
            trials.append((quality(rows),a,b,metrics(rows)))
    _,a,b,val = max(trials)
    print("Validation", a,b,val,flush=True)
    if not with_baseline:
        return
    from baseline import baseline
    classical = []
    for strength in (.75,.90,1.,1.10,1.25):
        rows = [compare(baseline(im, strength), ref) for im,ref,_ in data]
        classical.append((quality(rows),strength,metrics(rows)))
    _,strength,base = max(classical)
    params = dict(atom_min=a,bond_min=b,strength=strength,validation=val,baseline=untyped(base))
    print("Baseline",strength,base,flush=True)
    (folder/"thresholds.json").write_text(json.dumps(params,indent=2))


def evaluate(folder):
    from baseline import baseline
    params = json.loads((folder/"thresholds.json").read_text())
    data = list(samples("test"))
    heat = infer(restore(folder), data)
    nn = np.stack([compare(extract(h,params["atom_min"],params["bond_min"]),ref)
                  for h,(_,ref,_) in zip(heat,data)])
    base = np.stack([compare(baseline(im,params["strength"]),r) for im,r,_ in data])
    # Paired bootstrap by molecule, so the four views of each molecule stay together.
    rng = np.random.default_rng(191)
    groups = len(data)//4
    index = rng.integers(groups,size=(2000,groups))
    def f1(arr, k):
        a = arr.reshape(groups,4,-1).sum(1)[index].sum(1)
        return 2*a[:,k]/(a[:,k+1]+a[:,k+2])
    interval = {name:np.quantile(f1(nn,k)-f1(base,k),[.025,.975]).round(4).tolist()
                for name,k in [("atom",0),("edge",4)]}
    result = dict(model=report(nn), baseline={k:untyped(v) for k,v in report(base).items()}, f1_difference_95ci=interval)
    for key in ("all", *CASES):
        print(key, result["model"][key],result["baseline"][key])
    print(interval)
    (folder/"test.json").write_text(json.dumps(result,indent=2))
    rows = [dict(key=r["key"],condition=c,model=metrics([u]),baseline=untyped(metrics([v])))
            for (_,r,c),u,v in zip(data,nn,base)]
    (folder/"per_image.json").write_text(json.dumps(rows,indent=1))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=("val","tune","test"))
    ap.add_argument("--folder", type=Path, default=ROOT/"runs"/"pilot")
    a = ap.parse_args()
    torch.set_num_threads(2)
    if a.action == "test":
        evaluate(a.folder)
    else:
        tune(a.folder, a.action=="tune")
