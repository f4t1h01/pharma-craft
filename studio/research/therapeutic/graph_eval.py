"""Replay the six frozen checkpoints on CPU, then export the validation winner."""
import base64
import csv
import hashlib
import json
from pathlib import Path

import numpy as np
import torch
from rdkit import Chem, DataStructs

from external import collect
from graph_data import encode, FP
from graph_net import GraphNet
from train import predict

ROOT = Path(__file__).resolve().parent
WEIGHTS = ROOT / "raw/graph"


def read(name):
    return json.loads((WEIGHTS / name).read_text())


def metrics(scores, truth):
    rank = np.argsort(-scores, axis=1, kind="stable")[:, :3]
    correct = np.take_along_axis(truth, rank, axis=1)
    return dict(n=len(rank), hits=int(correct[:, 0].sum()), top3=int(correct.any(1).sum()))


def compare(rows, test, y, scores):
    params = json.loads((ROOT.parents[1] / "dist/therapeutic.json").read_text())
    bank = [FP.GetFingerprint(r["mol"]) for r in rows]
    sim = np.array([DataStructs.BulkTanimotoSimilarity(FP.GetFingerprint(t["mol"]), bank)
                    for t in test])
    train_y = np.array([[code in r["codes"] for code in sorted(params["groups"])] for r in rows])
    ranks, close, votes, support = predict(sim, train_y, params["k"], params["power"])
    keep = ((close >= params["minSimilarity"]) & (votes >= params["minVote"])
            & (support >= params["minSupport"]))
    same = scores.argmax(1) == ranks[:, 0]
    knn = y[np.arange(len(test)), ranks[:, 0]]
    net = y[np.arange(len(test)), scores.argmax(1)]
    return {key: dict(n=int(mask.sum()), neighbors=int(knn[mask].sum()), graph=int(net[mask].sum()))
            for key, mask in [("agree", keep & same), ("differ", keep & ~same), ("withheld", ~keep)]}


@torch.inference_mode()
def main():
    torch.set_num_threads(2)
    rows = list(csv.DictReader((ROOT / "references.csv").open()))
    parts = {r["id"]: r["split"] for r in csv.DictReader((ROOT / "splits.csv").open())}
    extra, _ = collect(rows)
    for row in rows:
        row.update(mol=Chem.MolFromSmiles(row["smiles"]), codes=set(row["codes"].split()))
    labels = sorted({c for r in rows for c in r["codes"]})
    train, val, test = [[r for r in rows if parts[r["id"]] == group]
                        for group in ("train", "validation", "test")]
    full = val + test + extra
    x, a = [torch.from_numpy(np.stack(t)) for t in zip(*(encode(r["mol"], 80) for r in full))]
    y = np.array([[code in r["codes"] for code in labels] for r in full])
    slices = dict(validation=slice(len(val)), test=slice(len(val), len(val)+len(test)),
                  external=slice(len(val)+len(test), None),
                  novel=np.flatnonzero([r.get("new", False) for r in full]))
    net = GraphNet(len(labels)).eval()

    def evaluate():
        return torch.cat([net(u, v) for u, v in zip(x.split(32), a.split(32))]).numpy()

    runs = read("runs.json")
    winner = runs["winner"]
    report = dict(pretraining=read("ready.json"), history=read("history.json"), train=len(train),
                  parameters=sum(p.numel() for p in net.parameters()), winner=winner, runs={})
    for name, info in runs["runs"].items():
        net.load_state_dict(torch.load(WEIGHTS / (name+".pt"), map_location="cpu", weights_only=True))
        logits = evaluate()
        counts = {key: metrics(logits[idx], y[idx]) for key, idx in slices.items()}
        print(name, counts, flush=True)
        report["runs"][name] = dict(epoch=info["selected"]["epoch"],
                                    gpuValidationHits=info["selected"]["hits"], **counts)
        if name == winner:
            selected = logits
            weights = {k: v.numpy().astype("<f2") for k, v in net.state_dict().items()}

    for mode in ("scratch", "transfer"):
        group = [item["test"] for k, item in report["runs"].items() if k.startswith(mode)]
        report[mode] = {metric: round(float(np.mean([t[metric]/t["n"] for t in group])), 5)
                        for metric in ("hits", "top3")}
    net.load_state_dict({k: torch.from_numpy(v) for k, v in weights.items()})
    exported = evaluate()
    ix = slices["test"]
    report["agreement"] = compare(train, test, y[ix], exported[ix])
    report["export"] = {key: metrics(exported[idx], y[idx]) for key, idx in slices.items()}
    report["export"]["changedFirst"] = int((exported.argmax(1) != selected.argmax(1)).sum())
    model = dict(labels=labels, train=[r["id"] for r in train],
                 params={k: base64.b64encode(v.tobytes()).decode() for k, v in weights.items()})
    out = ROOT.parents[1] / "dist/atc-graph.json"
    out.write_text(json.dumps(model, separators=(",", ":"))+"\n")
    report["sha256"] = hashlib.sha256(out.read_bytes()).hexdigest()
    (ROOT / "graph-report.json").write_text(json.dumps(report, indent=2)+"\n")
    examples = [dict(smiles=r["smiles"], logits=s.tolist()) for r, s in zip(val[:50], exported)]
    (ROOT / "raw/parity.json").write_text(json.dumps(examples))
    print(winner, report["agreement"], report["export"], report["parameters"])


if __name__ == "__main__":
    main()
