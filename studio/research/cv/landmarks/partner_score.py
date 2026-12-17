"""Offline scoring of the 260 anonymous images exported by partner.py.

python partner_score.py predictions.json --folder challenge --output agreement.json

The gate compares two histograms, never coordinates or connectivity. It can accept
wrong isomers. References enter scoring only. No thresholds or confidence tuning.
"""
import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path

from rdkit import Chem, rdBase

ROOT = Path(__file__).resolve().parent
CASES = ("clean", "blur", "grid", "mixed")


def _read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _parse(smiles):
    if not isinstance(smiles, str):
        raise ValueError("Expected a SMILES string (empty for no prediction)")
    if not smiles.strip():
        return None
    params = Chem.SmilesParserParams()
    params.parseName = False
    with rdBase.BlockLogs():
        mol = Chem.MolFromSmiles(smiles.strip(), params)
    return mol if mol is not None and mol.GetNumAtoms() else None


def _counts(mol):
    atoms = Counter(a.GetSymbol() if a.GetSymbol() in {"C", "N", "O"} else "X"
                    for a in mol.GetAtoms())
    bonds = Counter(str(b.GetBondType()).lower() for b in mol.GetBonds())
    return atoms, bonds


def score_one(submission, prediction, target):
    """Apply the fixed CNN agreement rule before checking the target."""
    if len(prediction["orders"]) != len(prediction["bonds"]):
        raise ValueError("Missing CNN bond orders")
    mol = _parse(submission["smiles"])
    valid = mol is not None
    atoms_agree = bonds_agree = False
    if valid:
        atoms, bonds = _counts(mol)
        atoms_agree = atoms == Counter(a[2] for a in prediction["atoms"])
        bonds_agree = bonds == Counter(prediction["orders"])
    retained = valid and atoms_agree and bonds_agree
    ref = _parse(target)
    if ref is None:
        raise ValueError("Invalid reference SMILES")
    exact = valid and (Chem.MolToSmiles(mol, isomericSmiles=True) ==
                       Chem.MolToSmiles(ref, isomericSmiles=True))
    return dict(image_id=submission["image_id"], valid=valid, exact=exact,
                atom_counts_agree=atoms_agree, bond_counts_agree=bonds_agree,
                retained=retained, false_accept=retained and not exact,
                flagged_wrong=valid and not exact and not retained,
                flagged_correct=exact and not retained)


def summarize(rows):
    def rate(n, d):
        return round(n / d, 6) if d else None

    n = len(rows)
    counts = Counter(k for row in rows for k, value in row.items() if value is True)
    valid, exact, kept = counts["valid"], counts["exact"], counts["retained"]
    kept_exact = kept - counts["false_accept"]
    return dict(images=n, invalid=n-valid, invalid_rate=rate(n-valid, n),
                exact=exact, exact_rate=rate(exact, n), exact_given_valid=rate(exact, valid),
                atom_counts_agree=counts["atom_counts_agree"],
                bond_counts_agree=counts["bond_counts_agree"],
                retained=kept, coverage=rate(kept, n), retained_exact=kept_exact,
                exact_given_retained=rate(kept_exact, kept),
                retained_exact_rate=rate(kept_exact, n),
                false_accepts=counts["false_accept"], flagged_wrong=counts["flagged_wrong"],
                flagged_correct=counts["flagged_correct"])


def _verify_manifest(folder, ids):
    manifest = _read(folder / "manifest.json")
    if [r["image_id"] for r in manifest] != ids:
        raise ValueError("Manifest IDs must be 0000 through 0259 in order")
    for row in manifest:
        name = row["image_id"] + ".png"
        if row["file"] != name or hashlib.sha256((folder / name).read_bytes()).hexdigest() != row["sha256"]:
            raise ValueError(f"Filename or checksum mismatch: {name}")


def evaluate(predictions, folder=None):
    inputs = _read(predictions)
    ids = [f"{i:04d}" for i in range(260)]
    if not isinstance(inputs, list) or sorted(r["image_id"] for r in inputs) != ids:
        raise ValueError("Expected one prediction per image ID from 0000 to 0259, without duplicates")
    if folder is not None:
        _verify_manifest(Path(folder), ids)
    submitted = {r["image_id"]: r for r in inputs}
    cnn = _read(ROOT / "runs/modal/ordered/esol_predictions.json")[:260]
    groups = _read(ROOT / "split.json")["groups"]["test"]
    expected = [(key, case, smi) for key, smi in groups for case in CASES]
    if len(groups) != 65 or len(dict(groups)) != 65 or len(cnn) != len(ids):
        raise ValueError("Expected 65 unique ESOL groups with four images each")
    rows = []
    for image_id, (key, case, smi), record in zip(ids, expected, cnn):
        if (key, case) != (record["key"], record["condition"]) or record["reference"]["key"] != key:
            raise ValueError(f"Unexpected CNN reference or condition for {image_id}.png")
        row = score_one(submitted[image_id], record["prediction"], smi)
        rows.append(dict(row, key=key, condition=case, file=image_id + ".png"))
    return dict(rdkit=rdBase.rdkitVersion, manifest_verified=folder is not None,
                rule="Valid SMILES and identical atom class and bond order histograms. No tuning.",
                interpretation="Coverage uses all images. Flag counts exclude invalid predictions. "
                               "Count agreement cannot establish connectivity or stereochemistry.",
                all=summarize(rows),
                by_condition={c: summarize([r for r in rows if r["condition"] == c]) for c in CASES},
                per_image=rows)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("predictions", type=Path)
    ap.add_argument("--folder", type=Path, help="Optionally verify the original challenge manifest and PNGs")
    ap.add_argument("--output", type=Path, help="New JSON report path, including individual flags")
    args = ap.parse_args()
    result = evaluate(args.predictions, args.folder)
    if args.output:
        with args.output.open("x", encoding="utf-8") as out:
            json.dump(result, out, indent=2, allow_nan=False)
            out.write("\n")
    print(json.dumps({k: v for k, v in result.items() if k != "per_image"}, indent=2))
