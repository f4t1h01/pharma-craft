"""Fit a multi-label ATC level 2 classifier and test on held-out Murcko scaffolds."""
from pathlib import Path
import csv
import hashlib
import json
import numpy as np
from rdkit import Chem, DataStructs, rdBase
from rdkit.Chem import rdFingerprintGenerator

ROOT = Path(__file__).resolve().parent
FP = rdFingerprintGenerator.GetMorganGenerator(radius=2,fpSize=2048)


def predict(sim,y,k,power):
    index=np.argsort(-sim,axis=1,kind='stable')[:,:k]
    scores=np.take_along_axis(sim,index,axis=1)
    weights=scores**power
    votes=(weights[:,:,None]*y[index]).sum(axis=1)/weights.sum(axis=1,keepdims=True).clip(min=1e-14)
    ranks=np.argsort(-votes,axis=1,kind='stable')[:,:3]
    support=(y[index]*((scores>=.3)[:,:,None])).sum(axis=1)
    return ranks,scores[:,0],votes.max(1),np.take_along_axis(support,ranks[:,:1],axis=1)[:,0]


def evaluate(pred,truth,min_sim=0,min_vote=0,min_support=0):
    ranks,nearest,confidence,support=pred
    correct=np.take_along_axis(truth,ranks,axis=1)
    keep=(nearest>=min_sim)&(confidence>=min_vote)&(support>=min_support)
    hits=int(correct[keep,0].sum())
    count=int(keep.sum())
    return dict(n=len(keep),issued=count,hits=hits,top1=round(hits/count,4) if count else None,
                coverage=round(count/len(keep),4))


def main():
    groups=json.loads((ROOT/'groups.json').read_text())
    rows=list(csv.DictReader((ROOT/'references.csv').open()))
    codes=sorted({c for row in rows for c in row['codes'].split()})
    y=np.array([[c in row['codes'].split() for c in codes] for row in rows])
    fps=[FP.GetFingerprint(Chem.MolFromSmiles(r['smiles'])) for r in rows]
    def split(r):
        value=int(hashlib.sha256(('PharmaCraft-v1|'+r['scaffold']).encode()).hexdigest()[:8],16)%100
        return 'train' if value<70 else 'validation' if value<85 else 'test'
    parts=np.array([split(r) for r in rows])
    train,val,test=[np.flatnonzero(parts==name) for name in ('train','validation','test')]
    assert len({(r['key'][:14],s) for r,s in zip(rows,parts)})==len({r['key'][:14] for r in rows})
    def sim(query,ref):
        bank=[fps[i] for i in ref]
        return np.array([DataStructs.BulkTanimotoSimilarity(fps[i],bank) for i in query])
    vsim=sim(val,train)
    trials=[]
    for k in [3,5,9,15,25]:
        for power in [2,4,6,8]:
            pred=predict(vsim,y[train],k,power)
            trials.append(dict(k=k,power=power,**evaluate(pred,y[val])))
    winner=max(trials,key=lambda t:t['hits'])
    k,power=winner['k'],winner['power']
    pred=predict(vsim,y[train],k,power)
    # Prefer broad coverage with at least 75% precision on validation. Require
    # support from two nearby references before surfacing a class.
    options=[]
    for min_sim in [.3,.35,.4,.45,.5,.55,.6]:
        for vote in [.45,.55,.65,.75,.85,.95]:
            metrics=evaluate(pred,y[val],min_sim,vote,2)
            if metrics['issued']>=30 and metrics['top1']>=.75:
                options.append(dict(minSimilarity=min_sim,minVote=vote,minSupport=2,**metrics))
    if not options:
        print('No supported operating point',winner,len(train),len(val),len(test))
        for s in [.3,.4,.5]:
            print(s,evaluate(pred,y[val],s,.55,2))
        raise ValueError('No supported operating point')
    gate=max(options,key=lambda x:(x['issued'],x['hits']))
    tsim=sim(test,train)
    held=predict(tsim,y[train],k,power)
    prior=y[train].sum(0).argmax()
    baseline=int(y[test,prior].sum())
    report=dict(source='ChEMBL 37',rdkit=rdBase.rdkitVersion,train=len(train),validation=len(val),test=len(test),
                scaffolds=len(set(r['scaffold'] for r in rows)),groups=len(codes),trials=trials,winner=winner,
                gate=gate,mostFrequent=dict(code=codes[prior],hits=baseline),
                nearest=evaluate(predict(tsim,y[train],1,1),y[test]),
                unfiltered=evaluate(held,y[test]),
                filtered=evaluate(held,y[test],gate['minSimilarity'],gate['minVote'],2))
    print({key:value for key,value in report.items() if key!='trials'})
    (ROOT/'metrics.json').write_text(json.dumps(report,indent=2)+'\n')
    (ROOT/'splits.csv').write_text('id,split\n'+''.join(f"{r['id']},{s}\n" for r,s in zip(rows,parts)))
    # Deployment refit for a lazy classifier means indexing the whole reference corpus.
    model=dict(version='ChEMBL 37',license='CC BY-SA 3.0',groups={c:groups[c] for c in codes},k=k,power=power,
               minSimilarity=gate['minSimilarity'],minVote=gate['minVote'],minSupport=2,validation=report['filtered'],
               rows=[[r['key'],r['id'],r['name'],r['codes'].split(),list(fp.GetOnBits()),r["smiles"]] for r,fp in zip(rows,fps)])
    (ROOT.parents[1]/'dist/therapeutic.json').write_text(json.dumps(model,separators=(',',':'))+'\n')


if __name__=='__main__':
    main()
