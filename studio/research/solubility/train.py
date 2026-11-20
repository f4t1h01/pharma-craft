"""Freeze a local aqueous solubility model, held-out predictions and parity fixtures."""
import csv
import hashlib
import json
import math
import statistics
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from rdkit import Chem, rdBase
from rdkit.Chem import Crippen, Descriptors, Lipinski, rdFingerprintGenerator, rdMolDescriptors
from rdkit.Chem.Scaffolds import MurckoScaffold

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
SOURCE_HASH = "8c06a76f0c6487d29ab0f903e6a7a7139f189ab3c1178f159c8be8964602f189"
LABEL = "measured log solubility in mols per litre"
FEATURES = ["logp", "mw", "tpsa", "hbd", "hba", "rotors", "rings"]
ELEMENTS = {"C", "H", "N", "O", "S", "P", "F", "Cl", "Br", "I"}
GENERATOR = rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=2048)
COVERAGE = 0.9
MIN_SIMILARITY = 0.20
RIDGE = 1.0
PARTITIONS = {"train": 0.7, "calibration": 0.15, "test": 0.15}


def describe(mol):
    return {
        "smiles": Chem.MolToSmiles(mol),
        "formula": rdMolDescriptors.CalcMolFormula(mol),
        "logp": round(Crippen.MolLogP(mol), 3),
        "mw": round(Descriptors.MolWt(mol), 3),
        "tpsa": round(rdMolDescriptors.CalcTPSA(mol), 2),
        "hbd": Lipinski.NumHDonors(mol),
        "hba": Lipinski.NumHAcceptors(mol),
        "rotors": Lipinski.NumRotatableBonds(mol),
        "rings": Lipinski.RingCount(mol),
        "fp": list(GENERATOR.GetFingerprint(mol).GetOnBits()),
    }


def load():
    source = HERE / "delaney-processed.csv"
    if hashlib.sha256(source.read_bytes()).hexdigest() != SOURCE_HASH:
        raise ValueError("Unexpected source file. Check the MoleculeNet data checksum.")
    records = {}
    counts = Counter()
    with source.open(encoding="utf8", newline="") as stream:
        for i, row in enumerate(csv.DictReader(stream), start=1):
            counts["raw"] += 1
            mol = Chem.MolFromSmiles(row["smiles"].strip())
            if mol is None:
                counts["invalid"] += 1
                continue
            atoms = list(mol.GetAtoms())
            if len(Chem.GetMolFrags(mol)) != 1 or any(
                a.GetFormalCharge() or a.GetIsotope() or a.GetNumRadicalElectrons()
                or a.GetSymbol() not in ELEMENTS for a in atoms
            ) or not any(a.GetSymbol() == "C" for a in atoms):
                counts["unsupported"] += 1
                continue
            smiles = Chem.MolToSmiles(mol)
            if smiles not in records:
                records[smiles] = {
                    "id": f"ESOL-{i:04d}", "name": row["Compound ID"].strip(),
                    "scaffold": MurckoScaffold.MurckoScaffoldSmiles(mol=mol),
                    "record": describe(mol), "observations": [],
                }
            records[smiles]["observations"].append(float(row[LABEL]))
    for record in records.values():
        record["measured"] = statistics.median(record.pop("observations"))
    counts["unique"] = len(records)
    counts["collapsedDuplicateRows"] = counts["raw"] - counts["unsupported"] - counts["invalid"] - len(records)
    return list(records.values()), counts


def partition(records):
    # All acyclic molecules share the empty scaffold. Keep that large group intact.
    groups = defaultdict(list)
    for row in records:
        groups[row["scaffold"]].append(row)
    ordered = sorted(groups, key=lambda key: (-len(groups[key]), hashlib.sha256(key.encode()).digest()))
    parts = {key: [] for key in PARTITIONS}
    targets = {key: round(f * len(records)) for key, f in PARTITIONS.items()}
    targets["train"] = len(records) - targets["calibration"] - targets["test"]
    for scaffold in ordered:
        destination = max(parts, key=lambda key: targets[key] - len(parts[key]))
        parts[destination].extend(groups[scaffold])
    assert len({r["scaffold"] for r in records}) == sum(
        len({r["scaffold"] for r in rows}) for rows in parts.values()
    )
    return parts


def domain_reason(record, model):
    for key, bounds in zip(FEATURES, model["ranges"]):
        if not bounds[0] <= record[key] <= bounds[1]:
            return f"{key} is outside the training range."
    fp = set(record["fp"])
    for neighbor in model["trainingFingerprints"]:
        common = len(fp.intersection(neighbor))
        if common / (len(fp) + len(neighbor) - common) >= MIN_SIMILARITY:
            return ""
    return "No training structure reaches the minimum fingerprint similarity."


def predict(record, model):
    overlap = {"datasetSplit": model["referenceSplits"].get(record["smiles"])}
    reason = domain_reason(record, model)
    if reason:
        return {"status": "out-of-domain", "reason": reason, "logS": None, "lower": None, "upper": None} | overlap
    estimate = model["intercept"] + sum(
        weight * record[key] for key, weight in zip(FEATURES, model["weights"])
    )
    radius = model.get("intervalRadius", 0)
    return {"status": "estimated", "reason": "", "logS": estimate, "lower": estimate-radius, "upper": estimate+radius} | overlap


def save(path, obj):
    path.write_text(json.dumps(obj, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf8")


def main():
    records, curation = load()
    parts = partition(records)
    train = parts["train"]
    x = np.array([[r["record"][key] for key in FEATURES] for r in train])
    y = np.array([r["measured"] for r in train])
    av, scale = x.mean(0), x.std(0)
    z = (x-av)/scale
    ws = np.linalg.solve(z.T @ z + RIDGE * np.eye(len(FEATURES)), z.T @ (y-y.mean())) / scale
    model = {
        "version": "AqSol-R1", "endpoint": "aqueous log10(mol/L)", "features": FEATURES,
        "weights": ws.tolist(), "intercept": float(y.mean() - av @ ws),
        "ridgeAlpha": RIDGE, "ranges": np.array([x.min(0), x.max(0)]).T.tolist(),
        "allowedElements": sorted(ELEMENTS), "minSimilarity": MIN_SIMILARITY,
        "referenceSplits": {r["record"]["smiles"]: split for split, rows in parts.items() for r in rows},
        "trainingFingerprints": [r["record"]["fp"] for r in train],
        "splits": {k: len(rows) for k, rows in parts.items()},
        "scaffolds": {k: len({r["scaffold"] for r in rows}) for k, rows in parts.items()},
        "curation": dict(curation), "nominalCoverage": COVERAGE, "medianBaseline": float(np.median(y)),
        "rdkitVersion": rdBase.rdkitVersion, "sourceSha256": SOURCE_HASH,
    }
    errors = []
    for row in parts["calibration"]:
        prediction = predict(row["record"], model)
        if prediction["logS"] is not None:
            errors.append(abs(prediction["logS"]-row["measured"]))
    rank = math.ceil((len(errors) + 1) * COVERAGE)
    if rank > len(errors):
        raise RuntimeError("Too few calibration data to fit interval")
    model["intervalRadius"] = sorted(errors)[rank-1]
    model["eligibleCalibration"] = len(errors)

    holdout = []
    for row in sorted(parts["test"], key=lambda r: r["id"]):
        p = predict(row["record"], model)
        holdout.append({k: row[k] for k in ["id", "name", "measured"]} | {"smiles": row["record"]["smiles"]} | p)
    evaluated = [r for r in holdout if r["status"] == "estimated"]
    actual = np.array([r["measured"] for r in evaluated])
    estimate = np.array([r["logS"] for r in evaluated])
    errors = estimate-actual
    # A stronger comparison than the constant median: least squares fitted on
    # the identical fit partition using only the local Crippen logP.
    baseline_x = np.column_stack((np.ones(len(train)), x[:, FEATURES.index("logp")]))
    bias, slope = np.linalg.lstsq(baseline_x, y, rcond=None)[0]
    model["logPBaseline"] = {"intercept": float(bias), "slope": float(slope)}
    logp_by_smiles = {r["record"]["smiles"]: r["record"]["logp"] for r in parts["test"]}
    logp_predictions = np.array([bias+slope*logp_by_smiles[r["smiles"]] for r in evaluated])
    model["test"] = {
        "count": len(evaluated), "totalCount": len(holdout),
        "mae": float(np.abs(errors).mean()), "rmse": float(np.sqrt((errors**2).mean())),
        "baselineMae": float(np.abs(actual-model["medianBaseline"]).mean()),
        "logPBaselineMae": float(np.abs(actual-logp_predictions).mean()),
        "coverage": float(np.mean([r["lower"] <= r["measured"] <= r["upper"] for r in evaluated])),
    }
    save(PROJECT / "dist/solubility-model.json", model)
    save(HERE / "holdout.json", holdout)
    fixtures = []
    for label, smiles in [("paracetamol", "CC(=O)Nc1ccc(O)cc1"), ("chlorothioester", "CC(=O)Sc1ccc(Cl)cc1")]:
        record = describe(Chem.MolFromSmiles(smiles))
        fixtures.append({"name": label, "record": record, "expected": predict(record, model)})
    for st in ["estimated", "out-of-domain"]:
        match = next(r for r in holdout if r["status"] == st)
        row = next(r for r in parts["test"] if r["id"] == match["id"])
        fixtures.append({"name": row["id"], "record": row["record"], "expected": predict(row["record"], model)})
    save(HERE / "fixtures.json", fixtures)
    print(json.dumps({k:v for k,v in model.items() if k not in ["trainingFingerprints", "referenceSplits", "weights", "ranges"]}, indent=2))


if __name__ == "__main__":
    main()
