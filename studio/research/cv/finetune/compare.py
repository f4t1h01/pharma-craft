"""Score any number of recognisers on the same held-out drawings and rank them.

Each model hands in a CSV with the columns id,prediction (SMILES; empty = no answer).
Scores are recomputed here, so nobody's own accuracy numbers are used.

  python compare.py "MolScribe=runs/base.csv" "Ours=runs/hand_real.csv" "Said=runs/said.csv"
  python compare.py --template runs/todo.csv        list of drawings to recognise

The test drawings come from 5 people who appear in no training set. A model that was
trained on any of them (or on the same molecules) cannot be compared here.
"""
import argparse
import csv
import json
import random
from pathlib import Path

from rdkit import Chem, RDLogger

RDLogger.DisableLog("rdApp.*")
HERE = Path(__file__).parent


def canonical(smiles, stereo=True):
    mol = Chem.MolFromSmiles(smiles) if smiles else None
    return Chem.MolToSmiles(mol, isomericSmiles=stereo) if mol else None


def interval(flags, rng, rounds=2000):
    means = sorted(sum(rng.choices(flags, k=len(flags))) / len(flags) for _ in range(rounds))
    return [round(100 * means[int(rounds * q)], 1) for q in (.025, .975)]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("models", nargs="*", help="name=predictions.csv")
    parser.add_argument("--split", default="test")
    parser.add_argument("--template")
    parser.add_argument("--out", default=str(HERE / "runs/comparison.json"))
    args = parser.parse_args()
    truth = [r for r in csv.DictReader(open(HERE / "split.csv", encoding="utf-8")) if r["split"] == args.split]
    if args.template:
        with open(args.template, "w", newline="\n", encoding="utf-8") as file:
            file.write("id,prediction\n" + "".join(f"{r['id']},\n" for r in truth))
        return print(len(truth), "drawings listed in", args.template)
    answers = {r["id"]: (canonical(r["smiles"]), canonical(r["smiles"], False)) for r in truth}
    table, right = {}, {}
    for spec in args.models:
        name, path = spec.split("=", 1)
        given = {r["id"]: r["prediction"] for r in csv.DictReader(open(path, encoding="utf-8"))}
        missing = [i for i in answers if i not in given]
        if missing:
            raise SystemExit(f"{name}: {len(missing)} of {len(answers)} drawings have no row, e.g. {missing[:3]}")
        full = [int(canonical(given[i]) == answers[i][0]) for i in answers]
        flat = [int(canonical(given[i], False) == answers[i][1]) for i in answers]
        valid = [int(canonical(given[i]) is not None) for i in answers]
        right[name] = flat
        share = lambda flags: round(100 * sum(flags) / len(flags), 1)
        table[name] = {"structure": share(flat), "structure_95": interval(flat, random.Random(0)),
                       "structure_and_stereo": share(full), "valid": share(valid)}
    print(f"{args.split}: {len(answers)} drawings\n{'model':<26}{'structure':>10}{'95% interval':>16}{'+ stereo':>10}{'valid':>8}")
    for name, row in sorted(table.items(), key=lambda kv: -kv[1]["structure"]):
        low, high = row["structure_95"]
        print(f"{name:<26}{row['structure']:>9}%{f'{low}-{high}':>16}{row['structure_and_stereo']:>9}%{row['valid']:>7}%")
    names = list(right)
    pairs = {f"{a} vs {b}": {"only_first": sum(x > y for x, y in zip(right[a], right[b])),
                             "only_second": sum(x < y for x, y in zip(right[a], right[b]))}
             for k, a in enumerate(names) for b in names[k + 1:]}
    for pair, row in pairs.items():
        print(f"{pair}: {row['only_first']} read only by the first, {row['only_second']} only by the second")
    Path(args.out).write_text(json.dumps({"split": args.split, "drawings": len(answers), "models": table, "pairs": pairs}, indent=1))


if __name__ == "__main__":
    main()
