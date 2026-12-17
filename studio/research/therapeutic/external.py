"""Local-only ATC-SMILES + KEGG join. Export counts, never raw external records."""
from collections import Counter, defaultdict
import csv
import hashlib
from pathlib import Path
import re
import urllib.request

from rdkit import Chem, rdBase
from rdkit.Chem.MolStandardize import rdMolStandardize as std
from rdkit.Chem.Scaffolds.MurckoScaffold import MurckoScaffoldSmiles

ROOT = Path(__file__).resolve().parent
SOURCES = {
    "atc.csv": ("https://raw.githubusercontent.com/lookwei/ATC_CNN/master/data/ATC_SMILES.csv",
                "e5b50337aee974cddce23a668009647aa3c5192987c7a5b378177e5c628372fd"),
    "atc-link.tsv": ("https://rest.kegg.jp/link/atc/drug",
                     "b93b9f0b9e5c550feaafbee6ca1591c964373687fc29fdc6d82785e8e6291a72"),
}


def check_inputs(fetch=False):
    for file, (url, expected) in SOURCES.items():
        path = ROOT / "raw" / file
        if not path.exists() and fetch:
            path.parent.mkdir(exist_ok=True)
            with urllib.request.urlopen(url, timeout=90) as response:
                data = response.read()
            path.write_bytes(data)
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError(f"{file} changed. Review the new snapshot before re-running.")


def connectivity(mol):
    # Ignore stereo, isotope and protonation distinctions for leakage checks.
    parent = std.Uncharger().uncharge(mol)
    for atom in parent.GetAtoms():
        atom.SetIsotope(0)
    return Chem.MolToInchiKey(parent)[:14]


def collect(rows):
    check_inputs()
    labels = defaultdict(set)
    for line in (ROOT/"raw/atc-link.tsv").read_text().splitlines():
        drug, code = line.split()
        if re.fullmatch(r'dr:D\d{5}',drug) and re.fullmatch(r'atc:[A-Z]\d{2}[A-Z]{2}\d{2}',code):
            labels[drug[3:]].add(code[4:7])
    counts = Counter()
    raw_rows = list(csv.DictReader((ROOT/"raw/atc.csv").open()))
    counts["source"] = len(raw_rows)
    scaffolds = {r["scaffold"] for r in rows}
    result = {}
    with rdBase.BlockLogs():
        seen = {connectivity(Chem.MolFromSmiles(r["smiles"])) for r in rows}
        for r in raw_rows:
            sid, s = r["KEGG_Drug_ID"], r["CanSmiles"]
            if sid not in labels:
                counts["unmapped"] += 1
                continue
            if "." in s:
                counts["multiComponent"] += 1
                continue
            m = Chem.MolFromSmiles(s)
            if not m or not 6 <= m.GetNumHeavyAtoms() <= 80:
                counts["invalidOrSize"] += 1
                continue
            atoms = {a.GetSymbol() for a in m.GetAtoms()}
            if 'C' not in atoms or atoms-set('CHNOPSFI')-{'Cl','Br','B'}:
                counts["elements"] += 1
                continue
            key = connectivity(m)
            if not key:
                counts["missingKey"] += 1
                continue
            if key in seen:
                counts["overlap"] += 1
                continue
            if key in result:
                result[key]["codes"].update(labels[sid])
                counts["duplicate"] += 1
                continue
            scaffold = MurckoScaffoldSmiles(mol=m,includeChirality=False) or "ACYCLIC"
            result[key] = dict(mol=m,codes=set(labels[sid]),scaffold=scaffold,new=scaffold not in scaffolds)
    assert not (seen & result.keys())
    assert sum(counts.values()) + len(result) == 2*len(raw_rows)
    counts["retained"] = len(result)
    return list(result.values()), dict(counts)


if __name__ == '__main__':
    check_inputs(fetch=True)
    data, counts = collect(list(csv.DictReader((ROOT/'references.csv').open())))
    print(counts, 'unseen scaffolds',sum(r['new'] for r in data))
