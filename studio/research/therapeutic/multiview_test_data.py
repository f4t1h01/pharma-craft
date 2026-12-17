"""Package held-out public inputs separately, loaded only after model selection."""
import csv
import numpy as np
from graph_data import Chem, encode
from graph_labels import ROOT

def pack_test():
    with (ROOT/"references.csv").open() as source:
        rows = list(csv.DictReader(source))
    with (ROOT/"splits.csv").open() as source:
        test = {r["id"] for r in csv.DictReader(source) if r["split"]=="test"}
    labels = sorted({code for r in rows for code in r["codes"].split()})
    rows = [r for r in rows if r["id"] in test]
    assert len(rows)==358 and len(labels)==85
    x,a = zip(*(encode(Chem.MolFromSmiles(r["smiles"]),80) for r in rows))
    y = np.array([[c in r["codes"].split() for c in labels] for r in rows],np.float32)
    np.savez_compressed(ROOT/"raw/atc-test.npz",testX=np.stack(x),testA=np.stack(a),testY=y)

if __name__=="__main__":
    pack_test()
