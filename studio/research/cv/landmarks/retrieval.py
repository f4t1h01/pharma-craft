"""From-scratch image/SMILES retrieval. No reference image or coordinates at inference."""
import json
import math
import os
import random
import re
import time
import zlib
from pathlib import Path

import numpy as np
import torch
from torch import nn
import torch.nn.functional as F


# Carbon is ubiquitous in this corpus. H is often implicit in drawings.
ELEMENTS = ("N", "O", "S", "F", "Cl", "Br", "I", "P")


def element_labels(formulas, device):
    sets = (set(re.findall(r"[A-Z][a-z]?", formula)) for formula in formulas)
    return torch.tensor([[symbol in atoms for symbol in ELEMENTS] for atoms in sets],
                        dtype=torch.float32, device=device)


@torch.no_grad()
def element_report(model, embeddings, formulas, cutoffs):
    scores = model.elements(embeddings * 14).sigmoid().cpu().numpy()
    truth = element_labels(formulas, "cpu").numpy().astype(bool)
    report = {}
    for i, symbol in enumerate(ELEMENTS):
        y = truth[:, i]
        if cutoffs is None:
            grid = np.arange(1, 100) / 100
            pred = scores[:, i, None] >= grid
            tp = (pred & y[:, None]).sum(0)
            f1 = 2 * tp / np.maximum(1, pred.sum(0) + y.sum())
            cutoff = float(grid[f1.argmax()]) if y.any() else 1.
        else:
            cutoff = cutoffs[symbol]["threshold"]
        pred = scores[:, i] >= cutoff
        tp, pos, support = int((pred & y).sum()), int(pred.sum()), int(y.sum())
        report[symbol] = dict(threshold=cutoff, support=support, predicted=pos, tp=tp,
                              precision=tp/pos if pos else None,
                              recall=tp/support if support else None,
                              f1=2*tp/(pos+support) if support else None)
    return report


def conv(in_ch, out_ch, stride=1):
    return nn.Sequential(nn.Conv2d(in_ch,out_ch,3,stride,1,bias=False),
                         nn.BatchNorm2d(out_ch),nn.SiLU())


class Residual(nn.Module):
    def __init__(self, width):
        super().__init__()
        self.net = nn.Sequential(conv(width,width), nn.Conv2d(width,width,3,1,1,bias=False),
                                 nn.BatchNorm2d(width))

    def forward(self,x):
        return F.silu(x+self.net(x))


class PairNet(nn.Module):
    """Residual image encoder and character Transformer with unit-norm projections."""
    def __init__(self):
        super().__init__()
        layers = [conv(1,32,2)]
        prev = 32
        for width, blocks in [(64,2),(128,2),(192,3),(288,2)]:
            layers.append(conv(prev,width,2))
            layers.extend(Residual(width) for _ in range(blocks))
            prev = width
        self.vision = nn.Sequential(*layers,nn.AdaptiveAvgPool2d(1),nn.Flatten(),
                                    nn.Linear(prev,384),nn.SiLU(),nn.Linear(384,192))
        self.chars = nn.Embedding(128,192,padding_idx=0)
        self.pos = nn.Parameter(.02*torch.randn(1,160,192))
        self.language = nn.Sequential(*(nn.TransformerEncoderLayer(192,6,512,dropout=.08,
                    activation="gelu",batch_first=True,norm_first=True) for _ in range(4)))
        self.project = nn.Sequential(nn.LayerNorm(192),nn.Linear(192,384),nn.GELU(),nn.Linear(384,192))
        self.elements = nn.Sequential(nn.Linear(192,128), nn.SiLU(), nn.Linear(128,len(ELEMENTS)))
        self.scale = nn.Parameter(torch.tensor(math.log(1/.07)))

    def image(self,x):
        return F.normalize(self.vision(x).float(),dim=1)

    def text(self,tokens):
        mask = tokens==0
        h = self.chars(tokens)+self.pos[:,:tokens.shape[1]]
        for layer in self.language:
            h = layer(h,src_key_padding_mask=mask)
        h = h.masked_fill(mask.unsqueeze(-1),0).sum(1)/(~mask).sum(1,keepdim=True).clamp(min=1)
        return F.normalize(self.project(h).float(),dim=1)

    def forward(self,x,tokens):
        return self.image(x),self.text(tokens)


def tokenize(strings):
    # The corpus consists of ASCII non-isomeric canonical SMILES.
    width = math.ceil(max(len(s) for s in strings)/8)*8
    if width>160:
        raise ValueError(" SMILES exceeds 160 characters")
    a=np.zeros((len(strings),width),dtype=np.uint8)
    for i,s in enumerate(strings):
        a[i,:len(s)] = np.frombuffer(s.encode("ascii"),dtype=np.uint8)
    return torch.from_numpy(a)


def augment(images):
    # Pixel transforms have no access to the text branch or target identity.
    n=images.size(0)
    def uniform():
        return torch.rand((n,1,1,1),device=images.device)
    a=(uniform()-.5)*.50
    scale=.95+uniform()*.23
    cs=torch.cos(a)*scale
    sn=torch.sin(a)*scale
    off=(uniform()-.5)*.09
    theta=torch.cat((cs,-sn,off,sn,cs,(uniform()-.5)*.09),dim=1).reshape(n,2,3)
    grid=F.affine_grid(theta,images.shape,align_corners=False)
    x=F.grid_sample(images,grid,align_corners=False)
    blur=(uniform()<.45)*uniform()*.88
    x=x*(1-blur)+F.avg_pool2d(x,3,1,1)*blur
    x=(x+torch.randn_like(x)*uniform()*.05).clamp(0,1)
    return torch.where(uniform()<.15,images,x)


def fetch(path,name,device):
    strings=json.loads((path/f"{name}.json").read_text())
    formulas=json.loads((path/f"{name}_formula.json").read_text())
    pixels=torch.empty((len(strings),1,160,160),dtype=torch.uint8,device=device)
    for i in range(0,len(strings),4096):
        buf=zlib.decompress((path/f"{name}-{i:06}.zlib").read_bytes())
        chunk=np.frombuffer(buf,dtype=np.uint8).copy().reshape(-1,1,160,160)
        assert len(chunk)==min(4096,len(strings)-i)
        pixels[i:i+len(chunk)].copy_(torch.from_numpy(chunk))
    return pixels,tokenize(strings).to(device),formulas


def enc(model,images,tokens,batch=128):
    a,b=[],[]
    model.eval()
    with torch.no_grad():
        for i in range(0,len(tokens),batch):
            with torch.autocast("cuda",dtype=torch.bfloat16,enabled=tokens.is_cuda):
                p,q = model(1-images[i:i+batch].float()/255.,tokens[i:i+batch].long())
            a.append(p)
            b.append(q)
    return torch.cat(a),torch.cat(b)


def validate(model, sample, threshold=None, cutoffs=None):
    images,tokens,formulas=sample
    a,b=enc(model,images,tokens)
    sim=a@b.T
    n=len(images)
    targets=torch.arange(n,device=sim.device)
    confidence,idx=sim.topk(5,dim=1)
    right=idx[:,0]==targets
    # Open-set trial: remove the correct candidate, keep the hardest impostor.
    wrong=sim.clone()
    wrong.fill_diagonal_(-2)
    hardest=wrong.max(dim=1).values
    if threshold is None:
        threshold=float(torch.quantile(hardest,.95,interpolation="higher"))
    accept=confidence[:,0]>threshold
    groups={}
    for i,f in enumerate(formulas):
        groups.setdefault(f,[]).append(i)
    score=sim.cpu().numpy()
    hits,eligible=0,0
    for indices in groups.values():
        if len(indices)>1:
            eligible+=len(indices)
            local=score[np.ix_(indices,indices)]
            hits+=int((local.argmax(1)==np.arange(len(indices))).sum())
    return dict(n=n,elements=element_report(model,a,formulas,cutoffs),top1=float(right.float().mean()),top5=float((idx==targets[:,None]).any(1).float().mean()),
                threshold=threshold,coverage=float(accept.float().mean()),
                retained_correct=int((right & accept).sum()),retained=int(accept.sum()),
                accuracy_among_accepted=float(right[accept].float().mean()) if accept.any() else None,
                false_accept_if_missing=float((hardest>threshold).float().mean()),
                same_formula_queries=eligible,same_formula_hits=hits,
                same_formula_top1=hits/eligible if eligible else None,
                same_formula_random=sum(len(v)>1 for v in groups.values())/eligible if eligible else None)


def batches(formulas,epoch,batch=256):
    # Present same-formula candidates together every other epoch.
    randomizer=random.Random(1228+epoch)
    if epoch%2:
        groups={}
        for i,f in enumerate(formulas):
            groups.setdefault(f,[]).append(i)
        all_groups=list(groups.values())
        randomizer.shuffle(all_groups)
        order=[i for group in all_groups for i in group]
    else:
        order=list(range(len(formulas)))
        randomizer.shuffle(order)
    return np.asarray(order[:len(order)//batch*batch],dtype=np.int64).reshape(-1,batch)


def save(obj,path):
    dest=path.with_suffix(".part")
    torch.save(obj,dest)
    os.replace(dest,path)


def write_json(obj,path):
    dest=path.with_suffix(".tmp")
    dest.write_text(json.dumps(obj,indent=2,allow_nan=False))
    os.replace(dest,path)


def fit(source, output, commit, expires, epochs=64):
    torch.manual_seed(9103)
    torch.set_num_threads(2)
    torch.backends.cuda.matmul.allow_tf32=True
    torch.backends.cudnn.allow_tf32=True
    device="cuda"
    batch=256
    images,tokens,formulas=fetch(source,"train",device)
    targets=element_labels(formulas,device)
    counts=targets.sum(0)
    weights=((len(formulas)-counts)/counts.clamp(min=1)).clamp(1,20)
    print("Train support",dict(zip(ELEMENTS,counts.tolist())),flush=True)
    val=fetch(source,"val",device)
    model=PairNet().to(device,memory_format=torch.channels_last)
    print("Loaded",len(tokens),"train",len(val[0]),"validation",sum(p.numel() for p in model.parameters()),"parameters",flush=True)
    opt=torch.optim.AdamW(model.parameters(),lr=3e-4,weight_decay=.02,fused=True)
    steps=len(tokens)//batch
    previous=output/"latest.pt"
    best=output/"best.pt"
    history=[]
    if previous.exists():
        old=torch.load(previous,map_location="cpu",weights_only=True)
        history=old["history"]
        model.load_state_dict(old["model"])
        opt.load_state_dict(old["optimizer"])
        torch.cuda.set_rng_state(old["random"])
        del old
    for epoch in range(len(history)+1,epochs+1):
        if time.time() > expires-300:
            break
        start=time.time()
        model.train()
        order=torch.from_numpy(batches(formulas,epoch,batch)).to(device)
        running=torch.zeros((),device=device)
        for j,index in enumerate(order):
            step=steps*(epoch-1)+j
            lr=3e-4*min(1.,(step+1)/1000)*(.1+.9*.5*(1+math.cos(math.pi*step/(epochs*steps))))
            opt.param_groups[0]["lr"]=lr
            x=augment(1-images[index].float()/255.).contiguous(memory_format=torch.channels_last)
            t=tokens[index].long()
            opt.zero_grad(set_to_none=True)
            with torch.autocast("cuda",dtype=torch.bfloat16):
                a,b=model(x,t)
            logits=model.scale.exp().clamp(max=100.)*(a@b.T)
            labels=torch.arange(batch,device=device)
            loss=.5*(F.cross_entropy(logits,labels)+F.cross_entropy(logits.T,labels))
            aux=F.binary_cross_entropy_with_logits(model.elements(a*14),targets[index],pos_weight=weights)
            loss=loss+.75*aux
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(),1.)
            opt.step()
            running+=loss.detach()
            if j%200==0:
                print("Epoch",epoch,"batch",j,"of",steps,"loss",round(float(running)/(j+1),4),flush=True)
                if not math.isfinite(float(running)):
                    raise RuntimeError("nonfinite loss")
                if time.time() > expires-180:
                    break
        if j+1<steps:
            break
        metrics=validate(model,val)
        row=dict(epoch=epoch,seconds=round(time.time()-start,2),loss=float(running)/steps,**metrics)
        improved=not history or row["top1"]>max(r["top1"] for r in history)
        history.append(row)
        if improved:
            save(dict(model=model.state_dict(),metrics=row),best)
        print("Validation",row,flush=True)
        save(dict(model=model.state_dict(),optimizer=opt.state_dict(),history=history,
                  random=torch.cuda.get_rng_state()),previous)
        write_json(history,output/"history.json")
        commit()
        if epoch>=14 and max(r["top1"] for r in history[-7:])<=max(r["top1"] for r in history[:-7]):
            break
    if not best.exists():
        raise RuntimeError("No checkpoint reached before deadline")
    checkpoint=torch.load(best,map_location="cpu",weights_only=True)
    model.load_state_dict(checkpoint["model"])
    selected=checkpoint["metrics"]
    test=fetch(source,"test",device)
    result=dict(selected_epoch=selected["epoch"],epochs_run=len(history),validation=selected,
                test=validate(model,test,selected["threshold"],selected["elements"]),training_count=len(images))
    write_json(result,output/"final.json")
    commit()
    print("FINAL",result,flush=True)
    return result
