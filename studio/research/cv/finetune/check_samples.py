"""Send the site's example drawings to a running OCSR service, as the site does.

    ocsr/.venv/Scripts/python research/cv/finetune/check_samples.py [http://127.0.0.1:8766/recognize]

Two readings per photo (notebook lines removed, and as it is); the more confident valid one
wins. Stereo is ignored: the drawings have none.
"""
import csv
import json
import sys
import urllib.request
from pathlib import Path

from rdkit import Chem

STUDIO = Path(__file__).resolve().parents[3]
url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8766/recognize"
drugs = {d["id"]: d["ref"]["SMILES"] for d in json.loads((STUDIO / "engine/catalog.json").read_text(encoding="utf-8"))}
drugs |= {"phenacetin": "CCOc1ccc(NC(C)=O)cc1", "mefenamic-acid": "Cc1cccc(Nc2ccccc2C(=O)O)c1C"}


def flat(smiles):
    mol = Chem.MolFromSmiles(smiles) if smiles else None
    return Chem.MolToSmiles(mol, isomericSmiles=False) if mol else ""


rows = []
for path in sorted((STUDIO / "dist/data/photo-samples").glob("*.jpg")):
    request = urllib.request.Request(url + "?compare=true&pencil=true", path.read_bytes(), {"Content-Type": "image/jpeg"})
    answer = json.load(urllib.request.urlopen(request, timeout=120))
    cleaned, raw = answer["results"]
    valid = sorted((r for r in (cleaned, raw) if r["valid"]), key=lambda r: -r["confidence"])
    truth = flat(drugs[path.stem.split("-", 1)[1]])
    hit = [int(flat(r["canonicalSmiles"]) == truth) for r in (cleaned, raw, valid[0] if valid else cleaned)]
    rows.append([path.name, *hit, answer["timing"]["modelMs"]])
    print(*rows[-1])
print("total", *(sum(r[i] for r in rows) for i in (1, 2, 3)), "of", len(rows))
with open(Path(__file__).parent / "results/site_samples.csv", "w", newline="", encoding="utf-8") as file:
    csv.writer(file).writerows([["drawing", "lines_removed", "as_is", "site", "model_ms"], *rows])
