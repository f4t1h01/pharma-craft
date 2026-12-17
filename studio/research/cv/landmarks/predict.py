"""Standalone inference. No SMILES, reference coordinates or RDKit at prediction time."""
import cv2
import numpy as np
import torch

from model import LABELS, ORDERS, Landmarks, tensor


def restore(folder):
    weights = torch.load(folder / "best.pt", map_location="cpu", weights_only=True)
    model = Landmarks(weights.get("ordered",False))
    model.load_state_dict(weights["weights"])
    return model.to(memory_format=torch.channels_last).eval()


@torch.inference_mode()
def predict(model, inputs):
    out = model(tensor(inputs, "cpu"))
    maps = [out[:,:2].sigmoid(),out[:,2:6].softmax(1)]
    if out.shape[1] == 10:
        maps.append(out[:,6:].softmax(1))
    return torch.cat(maps,1).numpy()


def peaks(h, threshold):
    local_max = cv2.dilate(h, np.ones((5,5), np.uint8))
    yy, xx = np.nonzero((h >= threshold) & (local_max == h))
    # Exclude flat plateaus on pathological non-drawing uploads. Limit work on clutter.
    values = h[yy, xx]
    rank = np.argsort(-values)[:96]
    return xx[rank], yy[rank]


def extract(heat, atom_min, bond_min):
    x, y = peaks(heat[0], atom_min)
    ordered = len(heat) == 10
    if not len(x):
        return {"atoms": [], "bonds": [], **({"orders": []} if ordered else {})}
    labels = heat[2:6, y, x].argmax(0)
    atoms = [[int(2*u), int(2*v), LABELS[e]] for u,v,e in zip(x,y,labels)]
    bx, by = peaks(heat[1], bond_min)
    lookup = {}
    if len(x) >= 2 and len(bx):
        pts = np.stack((x,y), axis=1).astype(float)*2
        first, second = np.triu_indices(len(pts), 1)
        dist = np.linalg.norm(pts[first]-pts[second],axis=1)
        dmat = np.linalg.norm(pts[:,None]-pts[None], axis=2)
        typical = np.median(np.partition(dmat,1,axis=1)[:,1])
        # Use the local scale of this drawing, never the length of a reference edge.
        ok = (dist > .53 * typical) & (dist < 1.50 * typical)
        first, second = first[ok], second[ok]
        if len(first):
            mids = (pts[first]+pts[second])*.5
            observed = np.stack((bx, by), axis=1)*2
            delta = np.linalg.norm(observed[:,None] - mids[None], axis=2)
            best = delta.argmin(axis=1)
            nearby = delta.min(axis=1) <= max(3., .235*typical)
            for i in np.flatnonzero(nearby):
                k = best[i]
                pair = (int(first[k]),int(second[k]))
                if pair not in lookup:
                    lookup[pair] = ORDERS[heat[6:,by[i],bx[i]].argmax()] if ordered else None
    edges = sorted(lookup)
    graph = {"atoms":atoms,"bonds":edges}
    if ordered:
        graph["orders"] = [lookup[p] for p in edges]
    return graph
