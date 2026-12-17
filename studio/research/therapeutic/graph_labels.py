"""Package public training and validation tensors only. No test set is uploaded."""
from pathlib import Path
import csv
import numpy as np
from graph_data import encode, Chem

ROOT=Path(__file__).resolve().parent


def pack():
    rows=list(csv.DictReader((ROOT/'references.csv').open()))
    split={r['id']:r['split'] for r in csv.DictReader((ROOT/'splits.csv').open())}
    labels=sorted({code for r in rows for code in r['codes'].split()})
    assert len(labels)==85
    arrays={}
    for group in ('train','validation'):
        selected=[r for r in rows if split[r['id']]==group]
        x,a=zip(*(encode(Chem.MolFromSmiles(r['smiles']),80) for r in selected))
        y=[[c in r['codes'].split() for c in labels] for r in selected]
        arrays[group+'X']=np.stack(x)
        arrays[group+'A']=np.stack(a)
        arrays[group+'Y']=np.asarray(y,np.float32)
        print(group,len(selected))
    np.savez_compressed(ROOT/'raw/atc-training.npz',**arrays)


if __name__=="__main__":
    pack()
