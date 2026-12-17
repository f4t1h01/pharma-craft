"""Same initial weights, same updates and labels, two drawing styles."""
import modal
from pathlib import Path

root = Path(__file__).resolve().parent
app = modal.App("pharmacraft-style-study")
vol = modal.Volume.from_name("pharmacraft-retrieval-v1")
cpu = (modal.Image.debian_slim(python_version="3.11")
       .apt_install("libexpat1","libxrender1","libxext6","libglib2.0-0")
       .pip_install("pillow==11.2.1","numpy==1.26.4","rdkit==2025.3.6","opencv-python-headless==4.11.0.86"))
gpu = (modal.Image.debian_slim(python_version="3.11").pip_install("torch==2.6.0","numpy==1.26.4")
       .add_local_file(root/"retrieval.py","/root/retrieval.py")
       .add_local_file(root/"runs/zinc-best.pt","/root/start.pt"))


@app.function(image=cpu, cpu=(2,2), memory=(4096,4096), timeout=900, retries=0,
              max_containers=1, volumes={"/vol":vol})
def draw():
    from rdkit import Chem
    from rdkit.Chem.Draw import rdMolDraw2D
    import numpy as np
    import cv2
    import json
    import zlib
    from pathlib import Path
    dest = Path("/vol/style")
    dest.mkdir(exist_ok=True)
    if (dest/"ready").exists():
        return
    rng = np.random.default_rng(1921)
    for split,n in [("train",24576),("val",1024),("test",1024)]:
        rows=json.loads(Path(f"/vol/zinc/{split}.json").read_text())[:n]
        for mode in (["mixed"] if split=="train" else ["thick","rotated"]):
            for i in range(0,n,4096):
                batch=[]
                for s in rows[i:i+4096]:
                    d=rdMolDraw2D.MolDraw2DCairo(192,192)
                    opt=d.drawOptions()
                    opt.bondLineWidth=rng.uniform(1.2,2.6) if mode=="mixed" else 2.
                    opt.padding=rng.uniform(.045,.115) if mode=="mixed" else .075
                    opt.rotate=0. if mode=="thick" else rng.uniform(-180.,180.)
                    d.DrawMolecule(Chem.MolFromSmiles(s))
                    d.FinishDrawing()
                    pic=cv2.imdecode(np.frombuffer(d.GetDrawingText(),np.uint8),cv2.IMREAD_GRAYSCALE)
                    batch.append(cv2.resize(pic,(160,160),interpolation=cv2.INTER_AREA))
                (dest/f"{split}-{mode}-{i}.z").write_bytes(zlib.compress(np.stack(batch),1))
                print(split,mode,i+len(batch),flush=True)
    (dest/"ready").write_text("1")
    vol.commit()


@app.function(image=gpu,gpu="A100-40GB",cpu=(2,2),memory=(8192,8192),timeout=1200,retries=0,
              max_containers=1,volumes={"/vol":vol})
def experiment():
    import json
    import numpy as np
    import sys
    import time
    import zlib
    import torch
    import torch.nn.functional as F
    from pathlib import Path
    sys.path.insert(0,"/root")
    from retrieval import PairNet, augment, save, tokenize, element_labels, validate, write_json
    target=Path("/vol/style")
    if not (target/"ready").exists() or (target/"scores.json").exists():
        return
    deadline=target/"deadline"
    if not deadline.exists():
        deadline.write_text(str(time.time()+1080))
        vol.commit()
    expiry=float(deadline.read_text())
    if time.time()>expiry:
        return
    torch.backends.mha.set_fastpath_enabled(False)
    torch.set_num_threads(2)
    def data(split,n,mode):
        source=Path("/vol/zinc")
        strings=json.loads((source/f"{split}.json").read_text())[:n]
        formulas=json.loads((source/f"{split}_formula.json").read_text())[:n]
        def read(i):
            p=target/f"{split}-{mode}-{i}.z" if mode else source/f"{split}-{i:06}.zlib"
            buf=zlib.decompress(p.read_bytes())
            return torch.from_numpy(np.frombuffer(buf,np.uint8).reshape(-1,1,160,160)[:n].copy()).cuda()
        return torch.cat([read(i) for i in range(0,n,4096)]),tokenize(strings).cuda(),formulas

    n=24576
    x,t,formulas=data("train",n,None)
    x2=data("train",n,"mixed")[0]
    val=data("val",4096,None)
    tests={mode or "standard":data("test",1024,mode) for mode in (None,"thick","rotated")}
    y=element_labels(formulas,"cuda")
    weights=((n-y.sum(0))/y.sum(0).clamp(min=1)).clamp(1,20)
    start=torch.load("/root/start.pt",map_location="cpu",weights_only=True)
    assert start["metrics"]["epoch"]==4
    results={}
    for variant in ("control","mixed"):
        torch.manual_seed(143)
        model=PairNet().to("cuda",memory_format=torch.channels_last)
        model.load_state_dict(start["model"])
        model.train()
        opt=torch.optim.AdamW(model.parameters(),lr=6e-5,weight_decay=.02,fused=True)
        for epoch in range(6):
            if time.time()>expiry:
                raise TimeoutError("Study deadline")
            for ids in torch.randperm(n,device="cuda").split(256):
                flags=torch.rand((256,1,1,1),device="cuda")<.5
                img=torch.where(flags,x2[ids],x[ids]) if variant=="mixed" else x[ids]
                opt.zero_grad(set_to_none=True)
                pixels=augment(1-img.float()/255.).contiguous(memory_format=torch.channels_last)
                with torch.autocast("cuda",dtype=torch.bfloat16):
                    a,b=model(pixels,t[ids].long())
                logits=model.scale.exp().clamp(max=100)*(a@b.T)
                labels=torch.arange(256,device="cuda")
                loss=.5*(F.cross_entropy(logits,labels)+F.cross_entropy(logits.T,labels))
                loss=loss+.75*F.binary_cross_entropy_with_logits(model.elements(a*14),y[ids],pos_weight=weights)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(),1.)
                opt.step()
            print(variant,epoch+1,float(loss),flush=True)
        metrics=dict(epoch=10,initial_epoch=4,variant=variant,**validate(model,val))
        save(dict(model=model.state_dict(),metrics=metrics),target/f"{variant}.pt")
        results[variant]={key:validate(model,d,metrics["threshold"],metrics["elements"]) for key,d in tests.items()}
        print(variant,{k:v["top1"] for k,v in results[variant].items()},flush=True)
    write_json(results,target/"scores.json")
    vol.commit()
