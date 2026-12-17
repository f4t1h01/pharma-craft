"""Bounded three-view training, frozen retrieval evaluation and ATC transfer study."""
import math
import json
import time
import zlib
from pathlib import Path
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

from multiview import MultiView, GraphTower, distort, measure
from retrieval import PairNet, batches, fetch, element_labels, save, write_json

BATCH = 192
EPOCHS = 120
ROOT = Path("/vol")
OUT = ROOT/"multiview-v1"


def style(split):
    def read(i):
        mode = "mixed" if split == "train" else "rotated"
        buf = zlib.decompress((ROOT/"style"/f"{split}-{mode}-{i}.z").read_bytes())
        data = np.frombuffer(buf,np.uint8).copy().reshape(-1,1,160,160)
        return torch.from_numpy(data)
    return torch.cat([read(i) for i in range(0,24576 if split=="train" else 1024,4096)]).cuda()


def dataset(split):
    images, tokens, formulas = fetch(ROOT/"zinc",split,"cuda")
    file = ROOT/"graph-atc-v1/graphs.npz" if split=="train" else OUT/(split+".npz")
    with np.load(file) as pack:
        x, a, fp = [torch.from_numpy(pack[k]).cuda() for k in ("x","adj","fp")]
    if split == "train":
        indices = np.load(OUT/"keep.npy")
        formulas = [formulas[i] for i in indices]
        index = torch.from_numpy(indices).cuda()
    else:
        index = torch.arange(len(images),device="cuda")
    assert len(formulas)==len(x)==len(index)
    return images,tokens,formulas,index,x,a,fp,style(split)


@torch.no_grad()
def evaluate(model, data, thresholds=None, seed=378):
    model.eval()
    im, tokens, _, _, x, a, _, rotated = data
    gen = torch.Generator(device="cuda").manual_seed(seed)
    def encode(inputs,func):
        with torch.autocast("cuda",dtype=torch.bfloat16):
            return torch.cat([func(batch) for batch in inputs.split(128)])
    bank = encode(tokens,lambda t:model.text(t.long()))
    clean = encode(im,lambda t:model.image(1-t.float()/255))
    scan = encode(im,lambda t:model.image(distort(1-t.float()/255,gen)))
    turn = encode(rotated,lambda t:model.image(1-t.float()/255))
    views = {"text": bank}
    if isinstance(model, MultiView):
        with torch.autocast("cuda",dtype=torch.bfloat16):
            graph = torch.cat([model.structure(v,w) for v,w in zip(x.split(128),a.split(128))])
        views.update(graph=graph, joint=F.normalize(bank+graph,dim=1))
    result = {}
    for name, candidates in views.items():
        for mode,query in [("clean",clean),("scan",scan),("rotated",turn)]:
            key = mode+"_"+name
            result[key] = measure(query,candidates,None if thresholds is None else thresholds[key]["threshold"])
    return result


def atc_scores(model, tensors):
    x, a, y = tensors
    model.eval()
    with torch.no_grad():
        scores = torch.cat([model(v,w) for v,w in zip(x.split(64),a.split(64))])
        hits = y.gather(1,scores.topk(3,1).indices)
        ce = F.cross_entropy(scores,y/y.sum(1,keepdim=True))
        return dict(n=len(x), hits=int(hits[:,0].sum()), top3=int(hits.any(1).sum()), loss=float(ce))


class Classifier(nn.Module):
    def __init__(self):
        super().__init__()
        self.graph = GraphTower()
        self.head = nn.Sequential(nn.Dropout(.3),nn.Linear(256,85))

    def forward(self,x,a):
        return self.head(self.graph(x,a))


def labels(path,groups):
    with np.load(path) as packed:
        return {g:tuple(torch.from_numpy(packed[g+k]).cuda() for k in "XAY") for g in groups}


def transfer(encoder,commit,deadline):
    data = labels("/root/atc-training.npz",("train","validation"))
    x,a,y = data["train"]
    target = y/y.sum(1,keepdim=True)
    log = OUT/"atc-validation.json"
    trials = json.loads(log.read_text()) if log.exists() else {}
    for seed in (41,83,127):
        for mode in ("transfer","scratch"):
            key = mode+str(seed)
            if key in trials:
                continue
            torch.manual_seed(seed)
            model = Classifier()
            if mode=="transfer":
                model.graph.load_state_dict(encoder)
            model.cuda()
            opt = torch.optim.AdamW(model.parameters(),lr=.00025,weight_decay=.02,fused=True)
            history, best = [], None
            for epoch in range(32):
                if time.time()>deadline-90:
                    return dict(complete=False,finished=list(trials))
                model.train()
                opt.param_groups[0]["lr"] = .00025*(.55+.45*math.cos(math.pi*epoch/32))
                for idx in torch.randperm(len(x),device="cuda").split(64):
                    opt.zero_grad(set_to_none=True)
                    loss = F.cross_entropy(model(x[idx],a[idx]),target[idx],label_smoothing=.02)
                    loss.backward()
                    torch.nn.utils.clip_grad_norm_(model.parameters(),1.,error_if_nonfinite=True)
                    opt.step()
                row = dict(epoch=epoch+1,**atc_scores(model,data["validation"]))
                history.append(row)
                score = (row["hits"],-row["loss"])
                if best is None or score>best:
                    best, selected = score, row
                    state = {k:v.cpu().clone() for k,v in model.state_dict().items()}
            save(state, OUT/(key+".pt"))
            trials[key] = dict(selected=selected,history=history)
            write_json(trials,log)
            commit()
            print("ATC",key,selected,flush=True)
    champion = max(trials,key=lambda k:(trials[k]["selected"]["hits"],-trials[k]["selected"]["loss"]))
    test = labels("/root/atc-test.npz",("test",))["test"]
    metrics = {}
    model = Classifier().cuda()
    for key in trials:
        model.load_state_dict(torch.load(OUT/(key+".pt"),map_location="cpu",weights_only=True))
        metrics[key] = atc_scores(model,test)
    return dict(complete=True,selected=champion,test=metrics)


def run(commit,deadline):
    torch.set_num_threads(2)
    torch.set_float32_matmul_precision("high")
    torch.backends.mha.set_fastpath_enabled(False)
    torch.manual_seed(12291)
    val = dataset("val")
    model = MultiView().to("cuda",memory_format=torch.channels_last)
    opt = torch.optim.AdamW(model.parameters(),lr=.00027,weight_decay=.025,fused=True)
    latest, best = OUT/"latest.pt",OUT/"best.pt"
    history = []
    def status(**kw):
        write_json(dict(updated=time.time(),deadline=deadline,**kw),OUT/"status.json")
        commit()
        print(kw,flush=True)

    if latest.exists():
        ck = torch.load(latest,map_location="cpu",weights_only=True)
        history = ck["history"]
        model.load_state_dict(ck["model"])
        opt.load_state_dict(ck["opt"])
        torch.cuda.set_rng_state(ck["rng"])
        del ck
    if not (OUT/"frozen.json").exists():
        images,tokens,formulas,index,x,a,fp,mixed = dataset("train")
        y = element_labels(formulas,"cuda")
        weights = ((len(y)-y.sum(0))/y.sum(0).clamp(min=1)).clamp(1,20)
        steps = len(x)//BATCH
        status(phase="loading_complete",device=torch.cuda.get_device_name(),
               parameters=sum(p.numel() for p in model.parameters()),train=len(x),batches=steps)
        stop = "epochs"
        for epoch in range(len(history)+1,EPOCHS+1):
            if time.time()>deadline-2400:
                stop = "budget"
                break
            model.train()
            start = time.time()
            order = torch.from_numpy(batches(formulas,epoch,BATCH)).cuda()
            running = torch.zeros((),device="cuda")
            for j,ix in enumerate(order):
                step = (epoch-1)*steps+j
                rate = .00027*min(1.,(step+1)/1600)*(.55+.45*math.cos(math.pi*step/(steps*EPOCHS)))
                opt.param_groups[0]["lr"] = rate
                ids = index[ix]
                choose = (ids<len(mixed)) & (torch.rand(BATCH,device="cuda")<.65)
                raw = torch.where(choose[:,None,None,None],mixed[ids.clamp(max=len(mixed)-1)],images[ids])
                pix = distort(1-raw.float()/255).contiguous(memory_format=torch.channels_last)
                opt.zero_grad(set_to_none=True)
                with torch.autocast("cuda",dtype=torch.bfloat16):
                    views = model.image(pix),model.text(tokens[ids]),model.structure(x[ix],a[ix])
                loss = model.objective(views,fp[ix],y[ix],weights)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(),1.)
                opt.step()
                running += loss.detach()
                if j in (0,99,399,799,1199):
                    avg = float(running)/(j+1)
                    if not math.isfinite(avg):
                        raise ValueError("Non-finite loss")
                    print("epoch",epoch,"step",j+1,"loss",round(avg,5),"seconds",round(time.time()-start,2),flush=True)
                    if epoch==1 and j in (0,99,399) or j==799:
                        status(phase="training",epoch=epoch,batch=j+1,steps=steps,loss=avg,
                               seconds=time.time()-start,peakGB=torch.cuda.max_memory_allocated()/1e9)
                    if time.time()>deadline-2200:
                        break
            if j+1<steps:
                stop = "budget"
                break
            scores = evaluate(model,val)
            key = sum(scores[t+"_joint"]["hits"]/scores[t+"_joint"]["n"] for t in ("clean","scan","rotated"))/3
            row = dict(epoch=epoch,seconds=time.time()-start,loss=float(running)/steps,metric=key,scores=scores)
            if not history or key>max(r["metric"] for r in history):
                save(dict(model=model.state_dict(),selected=row),best)
            history.append(row)
            write_json(history,OUT/"history.json")
            save(dict(model=model.state_dict(),opt=opt.state_dict(),history=history,
                      rng=torch.cuda.get_rng_state()),latest)
            status(phase="validated",epoch=epoch,metric=key,loss=row["loss"],seconds=row["seconds"])
            if epoch>=24 and max(r["metric"] for r in history[-14:])<=max(r["metric"] for r in history[:-14]):
                stop = "plateau"
                break
        if not best.exists():
            raise RuntimeError("No complete epoch")
        write_json(dict(stop=stop,epochs=len(history)),OUT/"frozen.json")
        commit()
        del images,tokens,x,a,fp,mixed,views,opt
        torch.cuda.empty_cache()

    ck = torch.load(best,map_location="cpu",weights_only=True)
    model.load_state_dict(ck["model"])
    chosen = ck["selected"]
    del ck
    report = OUT/"retrieval.json"
    if not report.exists():
        status(phase="retrieval_test",selected=chosen["epoch"])
        test = dataset("test")
        results = {"multiview":evaluate(model,test,chosen["scores"],seed=1942)}
        for name,path in [("pairnet",ROOT/"retrieval/best.pt"),("mixed",ROOT/"style/mixed.pt")]:
            baseline = PairNet().cuda()
            state = torch.load(path,map_location="cpu",weights_only=True)
            baseline.load_state_dict(state["model"])
            results[name] = evaluate(baseline,test,evaluate(baseline,val),seed=1942)
        write_json(dict(selected=chosen["epoch"],test=results),report)
        commit()
    status(phase="atc_transfer")
    study = transfer(model.graph.cpu().state_dict(),commit,deadline)
    result = dict(retrieval=json.loads(report.read_text()),atc=study,
                  training=json.loads((OUT/"frozen.json").read_text()))
    write_json(result,OUT/"final.json")
    status(phase="finished" if study["complete"] else "partial",epochs=result["training"]["epochs"])
    return result["training"]
