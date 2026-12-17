"""No ATC labels in this stage. All inputs come from the ZINC graph cache."""
import json
import math
import os
from pathlib import Path
import time
import numpy as np
import torch
from graph_net import Pretrain


def pretrain(target, commit, expiry, epochs=6):
    torch.manual_seed(202612)
    torch.set_num_threads(2)
    torch.set_float32_matmul_precision('high')
    with np.load(target/'graphs.npz') as cache:
        x,adj,fp=[torch.from_numpy(cache[key]).cuda() for key in ('x','adj','fp')]
    net=Pretrain().cuda()
    opt=torch.optim.AdamW(net.parameters(),lr=.0015,weight_decay=.01,fused=True)
    history=[]
    batch=512
    steps=len(x)//batch
    path=target/'pretrain.pt'
    if path.exists():
        old=torch.load(path,map_location='cpu',weights_only=True)
        net.load_state_dict(old['model'])
        opt.load_state_dict(old['optimizer'])
        history=old['history']
        torch.cuda.set_rng_state(old['rng'])
    print(torch.cuda.get_device_name(0),len(x),'structures',steps,'batches',flush=True)
    shifts=torch.arange(7,-1,-1,device='cuda')
    for epoch in range(len(history),epochs):
        start=time.time()
        net.train()
        losses=torch.zeros((),device="cuda")
        order=torch.randperm(len(x),device='cuda')[:batch*steps].view(-1,batch)
        for j,ids in enumerate(order):
            step=epoch*steps+j
            rate=.0015*min(1.,(step+1)/150)*(.55+.45*math.cos(math.pi*step/(epochs*steps)))
            opt.param_groups[0]['lr']=rate
            opt.zero_grad(set_to_none=True)
            labels=((fp[ids].unsqueeze(-1)>>shifts)&1).flatten(1).float()
            with torch.autocast("cuda",dtype=torch.bfloat16):
                loss=net(x[ids],adj[ids],labels)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(),1.)
            opt.step()
            losses+=loss.detach()
            if j%150==0:
                print(epoch+1,j,'mean loss',round(float(losses)/(j+1),4),flush=True)
                if not math.isfinite(float(losses)) or time.time()>=expiry:
                    raise RuntimeError('Training interrupted by deadline or non-finite loss')
        history.append(dict(epoch=epoch+1,seconds=round(time.time()-start,2),loss=float(losses)/steps))
        torch.save(dict(model=net.state_dict(),optimizer=opt.state_dict(),history=history,
                        rng=torch.cuda.get_rng_state()),target/'pretrain.part')
        os.replace(target/'pretrain.part',path)
        torch.save(net.graph.state_dict(),target/'encoder.pt')
        (target/'history.json').write_text(json.dumps(history,indent=2))
        commit()
    return history
