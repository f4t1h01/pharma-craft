"""Compare four ATC rankers. Select by validation alone, evaluate frozen models."""
import csv
import json
import numpy as np
import torch
from sklearn.ensemble import ExtraTreesClassifier
from torch import nn
from train import ROOT, FP, Chem, DataStructs, predict
from external import collect

torch.set_num_threads(2)
CONFIG = json.loads((ROOT/'metrics.json').read_text())
ROWS = list(csv.DictReader((ROOT/'references.csv').open()))
LABELS = sorted({c for r in ROWS for c in r['codes'].split()})
SPLITS = {r['id']:r['split'] for r in csv.DictReader((ROOT/'splits.csv').open())}
PART = np.array([SPLITS[r['id']] for r in ROWS])
FPS = [FP.GetFingerprint(Chem.MolFromSmiles(r['smiles'])) for r in ROWS]
Y = np.array([[c in r['codes'].split() for c in LABELS] for r in ROWS],np.float32)


def bits(fps):
    x = np.zeros((len(fps),2048),np.float32)
    for i, fp in enumerate(fps):
        x[i,list(fp.GetOnBits())] = 1
    return x


def similarities(fps, bank):
    return np.array([DataStructs.BulkTanimotoSimilarity(fp,bank) for fp in fps])


def neural_net(x,y):
    torch.manual_seed(421)
    model=nn.Sequential(nn.Linear(2048,192),nn.ReLU(),nn.Dropout(.3),nn.Linear(192,len(LABELS)))
    opt=torch.optim.AdamW(model.parameters(),lr=.003,weight_decay=.01)
    data=torch.from_numpy(x)
    targets=torch.from_numpy(y)
    targets=targets/targets.sum(1,keepdim=True)
    for _ in range(32):
        for ii in torch.randperm(len(data)).split(128):
            opt.zero_grad()
            loss=nn.functional.cross_entropy(model(data[ii]),targets[ii])
            loss.backward()
            opt.step()
    return model.eval()


def fit(indices, queries):
    bank=[FPS[i] for i in indices]
    y=Y[indices]
    x=bits(bank)
    xt=bits(queries)
    sim=similarities(queries,bank)
    w=CONFIG['winner']
    ranks,nearest,vote,support=predict(sim,y,w['k'],w['power'])
    gate=CONFIG['gate']
    keep=(nearest>=gate['minSimilarity']) & (vote>=gate['minVote']) & (support>=gate['minSupport'])
    kernel=similarities(bank,bank)
    coeff=np.linalg.solve(kernel+.2*np.eye(len(bank)),y)
    forest=ExtraTreesClassifier(n_estimators=128,min_samples_leaf=2,max_features='sqrt',
                                random_state=421,n_jobs=2).fit(x,y)
    prob=forest.predict_proba(xt)
    forest_scores=np.stack([p[:,1] if p.shape[1]>1 else np.full(len(xt),c[0])
                            for p,c in zip(prob,forest.classes_)],axis=1)
    net=neural_net(x,y)
    with torch.no_grad():
        logits=net(torch.from_numpy(xt)).numpy()
    ranks_by_name={'neighbors':ranks}
    for name,score in [('ridge',sim@coeff),('trees',forest_scores),('mlp',logits)]:
        ranks_by_name[name]=np.argsort(-score,axis=1,kind='stable')[:,:3]
    return ranks_by_name,keep,nearest


def stats(truth,ranks,mask):
    correct=np.take_along_axis(truth,ranks,axis=1).astype(bool)
    return dict(issued=int(mask.sum()),hits=int(correct[mask,0].sum()),
                top3=int(correct[mask].any(axis=1).sum()))


def summarize(truth,models,keep,nearest,subset):
    table={k:stats(truth,r,subset) for k,r in models.items()}
    selected=keep&subset
    deployed=stats(truth,models['neighbors'],selected)
    bins=[]
    for lo,hi in [(0,.30),(.30,.45),(.45,.60),(.60,1.01)]:
        mask=subset&(nearest>=lo)&(nearest<hi)
        bins.append(dict(lo=lo,n=int(mask.sum()),**stats(truth,models['neighbors'],mask&keep)))
    return dict(n=int(subset.sum()),models=table,deployed=deployed,bands=bins)


def main():
    train=np.flatnonzero(PART=='train')
    val=np.flatnonzero(PART=='validation')
    test=np.flatnonzero(PART=='test')
    assert {ROWS[i]['scaffold'] for i in train}.isdisjoint(ROWS[i]['scaffold'] for i in test)
    idx=np.r_[val,test]
    scores,keep,nearest=fit(train,[FPS[i] for i in idx])
    v=np.arange(len(idx))<len(val)
    validation=summarize(Y[idx],scores,keep,nearest,v)
    winner=max(validation['models'],key=lambda k:validation['models'][k]['hits'])
    held=summarize(Y[idx],scores,keep,nearest,~v)
    assert held['deployed']['hits']==CONFIG['filtered']['hits']
    assert held['deployed']['issued']==CONFIG['filtered']['issued']
    print('Validation',validation['models'],'winner',winner,'test',held['models'],flush=True)
    external,counts=collect(ROWS)
    references=np.arange(len(ROWS))
    truth=np.array([[c in row['codes'] for c in LABELS] for row in external],bool)
    scores,keep,nearest=fit(references,[FP.GetFingerprint(row['mol']) for row in external])
    new=np.array([r['new'] for r in external])
    scopes={'external':np.ones(len(external),bool),'novel':new}
    summary=dict(winner=winner,validation=validation,test=held,exclusions=counts,
                 unknownLabelRows=int((~truth.any(1)).sum()))
    for label,mask in scopes.items():
        summary[label]=summarize(truth,scores,keep,nearest,mask)
        print(label,summary[label],flush=True)
    # Stress test only the deployed ranker. Do not retune rejection thresholds.
    sim=similarities([FP.GetFingerprint(row['mol']) for row in external],FPS)
    summary["stress"]=[]
    w=CONFIG["winner"]
    gate=CONFIG["gate"]
    for boundary in (1.01,.8,.6,.45):
        cropped=np.where(sim>=boundary,0.,sim)
        ranks,best,votes,counts=predict(cropped,Y,w["k"],w["power"])
        accepted=(best>=gate["minSimilarity"]) & (votes>=gate["minVote"]) & (counts>=gate["minSupport"])
        summary["stress"].append(dict(boundary=boundary,affected=int((sim>=boundary).any(axis=1).sum()),
                                      allHits=stats(truth,ranks,scopes["external"])["hits"],
                                      **stats(truth,ranks,accepted)))
    print(summary["stress"])
    assert summary["stress"][0]["hits"]==summary["external"]["deployed"]["hits"]
    (ROOT/'benchmark.json').write_text(json.dumps(summary,indent=2)+'\n')


if __name__=='__main__':
    main()
