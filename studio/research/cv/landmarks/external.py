"""Generate synthetic out-of-corpus views using only unseen FreeSolv structures."""
import json
import csv
import random
import hashlib
from pathlib import Path
from rdkit import Chem
import numpy as np
from make_data import BASE, ROOT, DATA, render


def build():
    path = BASE.parent / "data/external/freesolv/database.json"
    assert hashlib.sha256(path.read_bytes()).hexdigest() == "9133b2438af6081d4cf6ac040cb201c2e3ec953988a45248586f20f2f159c78a"
    def key(smi):
        return Chem.MolToInchiKey(Chem.MolFromSmiles(smi.strip()))[:14]
    with (BASE/"research/solubility/delaney-processed.csv").open() as f:
        blocked = {key(r["smiles"]) for r in csv.DictReader(f)}
    blocked.update(key(r["ref"]["SMILES"]) for r in json.loads((BASE/"engine/catalog.json").read_text()))
    refs, images = [], []
    rng = random.Random(2702)
    for uid, row in sorted(json.loads(path.read_text()).items()):
        smi = row["smiles"]
        token = key(smi)
        mol = Chem.MolFromSmiles(smi)
        if token in blocked or "." in smi or not 8 <= mol.GetNumHeavyAtoms() <= 40:
            continue
        blocked.add(token)
        im, ref = render(smi,rng)
        images.append(im)
        refs.append(dict(ref,key=token,source_id=uid))
    print("Unique FreeSolv groups",len(refs))
    np.save(DATA/"external.npy",np.stack(images))
    (DATA/"external.json").write_text(json.dumps(refs))


if __name__ == "__main__":
    build()
