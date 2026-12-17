"""One scratch training run. Pick checkpoints only on validation loss."""
import argparse
import json
import time
import numpy as np
import torch
from model import CASES, ROOT, Landmarks, distort, load, objective, target, tensor


def train(epochs, batch, device, seed, output, threads=4, perspective=False, ordered=False, balanced=False):
    torch.set_num_threads(threads)
    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)
    model = Landmarks(ordered).to(device, memory_format=torch.channels_last)
    opt = torch.optim.AdamW(model.parameters(), lr=.003)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs, eta_min=.00025)
    output.mkdir(exist_ok=True, parents=True)
    train_x, refs = load("train")
    if ordered:
        extra_x, extra_refs = load("train_perspective")
        assert {r["key"] for r in extra_refs}=={r["key"] for r in refs}
        train_x = np.concatenate((train_x,extra_x))
        refs = refs + extra_refs
    elif perspective:
        extra_x, extra_refs = load("train_perspective")
        assert len(extra_refs) == len(refs)//2
        assert all(r["key"]==refs[(i%400)*4]["key"] for i,r in enumerate(extra_refs))
        # Same number of updates and same structures. Replace two of four views.
        train_x = train_x.copy()
        for i, ref in enumerate(extra_refs):
            j = (i%400)*4 + 2 + i//400
            train_x[j], refs[j] = extra_x[i], ref
    if balanced and not ordered:
        raise ValueError("Use balanced only with order labels")
    rare = np.array([i for i,r in enumerate(refs) if "triple" in r.get("orders",[])])
    ordinary = np.array([i for i,r in enumerate(refs) if "triple" not in r.get("orders",[])])
    sampler = np.random.default_rng(seed+18000)
    val_x, val = load("val")
    val_rng = np.random.default_rng(611)
    fixed = [distort(x, c, val_rng) for x in val_x for c in CASES]
    nparams = sum(p.numel() for p in model.parameters())
    print(device, nparams, "parameters", len(refs), "train images", flush=True)
    ty = np.stack([target(r,ordered) for r in refs])
    vy = np.repeat(np.stack([target(r,ordered) for r in val]), len(CASES), 0)
    log, best = [], float("inf")
    for epoch in range(1, epochs+1):
        start = time.monotonic()
        model.train()
        order = rng.permutation(len(refs))
        if balanced:
            # 20% instead of 4% rare-containing views, equal number of updates.
            nr = len(order)//5
            sequence = np.concatenate((sampler.choice(rare,nr,replace=True),
                                       sampler.choice(ordinary,len(order)-nr,replace=False)))
            order = sequence[order]
        loss_sum = 0.
        for j in range(0,len(order),batch):
            ix = order[j:j+batch]
            ims = [distort(train_x[i], CASES[int(rng.integers(4))], rng) for i in ix]
            y = torch.from_numpy(ty[ix]).to(device).permute(0,3,1,2).float()/255
            opt.zero_grad(set_to_none=True)
            loss = objective(model(tensor(ims, device)), y)
            loss.backward()
            opt.step()
            loss_sum += loss.item()*len(ix)
        schedule.step()
        model.eval()
        vsum = 0.
        with torch.inference_mode():
            for j in range(0,len(fixed),batch):
                ims = fixed[j:j+batch]
                y = torch.from_numpy(vy[j:j+batch]).to(device).permute(0,3,1,2).float()/255
                vsum += objective(model(tensor(ims, device)), y).item()*len(ims)
        v = vsum/len(fixed)
        row = dict(epoch=epoch, train_loss=round(loss_sum/len(order),6), val_loss=round(v,6),
                   seconds=round(time.monotonic()-start,2))
        print(row, flush=True)
        log.append(row)
        if v < best:
            best = v
            torch.save(dict(weights=model.state_dict(), epoch=epoch, seed=seed, params=nparams,
                            batch=batch, epochs=epochs, perspective=perspective, ordered=ordered, balanced=balanced), output / "best.pt")
        (output / "history.json").write_text(json.dumps(log, indent=2))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--epochs", type=int, default=14)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    ap.add_argument("--seed", type=int, default=1183)
    ap.add_argument("--output", type=type(ROOT), default=ROOT / "runs" / "pilot")
    ap.add_argument("--balanced",action="store_true")
    ap.add_argument("--ordered",action="store_true")
    ap.add_argument("--perspective",action="store_true")
    ap.add_argument("--threads", type=int, default=4)
    train(**vars(ap.parse_args()))
