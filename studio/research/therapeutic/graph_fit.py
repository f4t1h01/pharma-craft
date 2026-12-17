"""Matched ATC training runs. Only the initial encoder differs within a seed."""
import json
import math
import time
import numpy as np
import torch
from torch.nn import functional as F
from graph_net import GraphNet

SEEDS=(41,83,127)
EPOCHS=40


def fit_one(path, data, seed, pretrained):
    torch.manual_seed(seed)
    model=GraphNet()
    if pretrained:
        state=torch.load(path/'encoder.pt',map_location='cpu',weights_only=True)
        missing=model.load_state_dict({k:v for k,v in state.items() if not k.startswith('readout.')},strict=False)
        assert set(missing.missing_keys)=={'readout.weight','readout.bias'}
    model.cuda()
    opt=torch.optim.AdamW(model.parameters(),lr=.0008,weight_decay=.02,fused=True)
    x,a,y=data['train']
    vx,va,vy=data['validation']
    target=y/y.sum(1,keepdim=True)
    val_target=vy/vy.sum(1,keepdim=True)
    history=[]
    best=None
    for epoch in range(EPOCHS):
        model.train()
        rate=.0008*(.55+.45*math.cos(math.pi*epoch/EPOCHS))
        opt.param_groups[0]['lr']=rate
        loss_sum=torch.zeros((),device='cuda')
        for ix in torch.randperm(len(x),device='cuda').split(96):
            logits=model(x[ix],a[ix])
            loss=F.cross_entropy(logits,target[ix],label_smoothing=.02)
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(),2)
            opt.step()
            loss_sum+=loss.detach()*len(ix)
        model.eval()
        with torch.no_grad():
            logits=model(vx,va)
            val_loss=float(F.cross_entropy(logits,val_target))
            hit=vy.gather(1,logits.topk(3,1).indices)
            row=dict(epoch=epoch+1,train_loss=float(loss_sum)/len(x),validation_loss=val_loss,
                     hits=int(hit[:,0].sum()),top3=int(hit.any(1).sum()))
            history.append(row)
            key=(row['hits'],-val_loss)
            if best is None or key>best:
                best=key
                selected=row
                weights={k:v.detach().cpu().clone() for k,v in model.state_dict().items()}
    name=('transfer' if pretrained else 'scratch')+str(seed)
    torch.save(weights,path/(name+'.pt'))
    print(name,selected,flush=True)
    return name,dict(seed=seed,selected=selected,history=history)


def run(path,source,commit,expiry):
    torch.set_num_threads(2)
    torch.set_float32_matmul_precision('high')
    with np.load(source) as d:
        data={group:tuple(torch.from_numpy(d[group+k]).cuda() for k in 'XAY')
              for group in ['train','validation']}
    result={}
    for seed in SEEDS:
        for pretrained in (False,True):
            if time.time()>expiry-60:
                raise TimeoutError('Fine-tuning deadline')
            name,item=fit_one(path,data,seed,pretrained)
            result[name]=item
            commit()
    winner=max(result,key=lambda name:(result[name]['selected']['hits'],
                                        -result[name]['selected']['validation_loss']))
    (path/'runs.json').write_text(json.dumps(dict(runs=result,winner=winner)))
    commit()
    return winner
