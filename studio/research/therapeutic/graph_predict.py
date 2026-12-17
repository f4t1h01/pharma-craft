"""Local CPU inference from a SMILES string using the frozen PyTorch checkpoint."""
import argparse
import csv
import json
from pathlib import Path

import torch
from rdkit import Chem

from graph_data import ATOMS, encode
from graph_net import GraphNet

ROOT = Path(__file__).resolve().parent


@torch.inference_mode()
def predict(smiles):
    mol = Chem.MolFromSmiles(smiles)
    if (mol is None or not 6 <= mol.GetNumAtoms() <= 80 or len(Chem.GetMolFrags(mol)) != 1
            or not any(a.GetAtomicNum() == 6 for a in mol.GetAtoms())
            or any(a.GetAtomicNum() not in ATOMS for a in mol.GetAtoms())
            or any(b.GetBondTypeAsDouble() not in (1, 1.5, 2, 3) for b in mol.GetBonds())):
        raise ValueError("Expected one supported organic structure with 6–80 atoms")
    rows = list(csv.DictReader((ROOT / "references.csv").open()))
    labels = sorted({c for row in rows for c in row["codes"].split()})
    names = json.loads((ROOT / "groups.json").read_text())
    winner = json.loads((ROOT / "graph-report.json").read_text())["winner"]
    model = GraphNet(len(labels)).eval()
    weights = ROOT / "raw/graph" / (winner + ".pt")
    model.load_state_dict(torch.load(weights, map_location="cpu", weights_only=True))
    x, a = encode(mol, mol.GetNumAtoms())
    logits = model(torch.from_numpy(x)[None], torch.from_numpy(a)[None])[0]
    ranking = [labels[i] for i in logits.topk(3).indices.tolist()]
    key = Chem.MolToInchiKey(mol)
    record = next((r for r in rows if r["key"] == key), None)
    splits = {r["id"]: r["split"] for r in csv.DictReader((ROOT / "splits.csv").open())}
    return dict(checkpoint=winner, reference=record and record["id"],
                split=record and splits[record["id"]],
                ranking=[dict(code=c, group=names[c]) for c in ranking],
                scope="Experimental ATC ranking only. No evidence of efficacy, safety or approval.")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("smiles")
    torch.set_num_threads(2)
    print(json.dumps(predict(cli.parse_args().smiles), indent=2))
