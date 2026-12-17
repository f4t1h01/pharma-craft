"""RDKit graph tensors. Feature definitions are shared with the JS inference tests."""
import hashlib
import json
from pathlib import Path
import numpy as np
from rdkit import Chem, rdBase
from rdkit.Chem import rdFingerprintGenerator

ATOMS = [6,7,8,9,15,16,17,35,53,5]
FP = rdFingerprintGenerator.GetMorganGenerator(radius=2,fpSize=2048)


def tag(mol):
    s=Chem.MolToSmiles(mol,isomericSmiles=False)
    return hashlib.sha256(s.encode()).hexdigest()


def encode(mol, size):
    # 0 is padding. Atom features: atomic number, degree, H count, charge, aromaticity.
    graph=np.zeros((size,5),dtype=np.uint8)
    adj=np.zeros((size,size),dtype=np.uint8)
    for a in mol.GetAtoms():
        i=a.GetIdx()
        z=a.GetAtomicNum()
        graph[i]=(1+ATOMS.index(z) if z in ATOMS else 11,12+min(5,a.GetDegree()),
                  18+min(4,a.GetTotalNumHs()),25+max(-2,min(2,a.GetFormalCharge())),28+int(a.GetIsAromatic()))
    for bond in mol.GetBonds():
        i,j=bond.GetBeginAtomIdx(),bond.GetEndAtomIdx()
        adj[i,j]=adj[j,i]=4 if bond.GetIsAromatic() else int(bond.GetBondTypeAsDouble())
    return graph,adj


def prepare(inputs,block,out):
    strings=json.loads(Path(inputs).read_text())
    excluded=set(json.loads(Path(block).read_text()))
    n=len(strings)
    x=np.zeros((n,56,5),np.uint8)
    adj=np.zeros((n,56,56),np.uint8)
    fp=np.zeros((n,256),np.uint8)
    size=0
    with rdBase.BlockLogs():
        for s in strings:
            if hashlib.sha256(s.encode()).hexdigest() in excluded:
                continue
            mol=Chem.MolFromSmiles(s)
            if not mol or mol.GetNumAtoms()>56:
                continue
            x[size],adj[size]=encode(mol,56)
            fp[size]=np.packbits(FP.GetFingerprintAsNumPy(mol))
            size+=1
            if size%40000==0:
                print("Prepared",size,"graphs",flush=True)
    np.savez(out,x=x[:size],adj=adj[:size],fp=fp[:size])
    return {"prepared":size,"source":n,"excluded":n-size,"rdkit":rdBase.rdkitVersion}


if __name__=="__main__":
    import csv
    from external import collect
    rows=list(csv.DictReader(open('references.csv')))
    extra,_=collect(rows)
    blocked={tag(Chem.MolFromSmiles(r['smiles'])) for r in rows}
    blocked.update(tag(r["mol"]) for r in extra)
    Path('raw/block.json').write_text(json.dumps(sorted(blocked)))
    print("Excluding",len(blocked),"non-stereo identities")
