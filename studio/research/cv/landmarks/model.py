"""Two heatmaps (atom centers, bond midpoints) plus C/N/O/other atom logits."""
import json
from pathlib import Path
import cv2
import numpy as np
import torch
from torch import nn
import torch.nn.functional as F

ROOT = Path(__file__).resolve().parent
SIZE = 192
LABELS = "CNOX"
ORDERS = ("single", "double", "triple", "aromatic")
CASES = ("clean", "blur", "grid", "mixed")
cv2.setNumThreads(1)


def block(a, b, stride=1):
    return nn.Sequential(nn.Conv2d(a, b, 3, stride, 1, bias=False), nn.BatchNorm2d(b), nn.ReLU())


class Landmarks(nn.Module):
    def __init__(self, ordered=False):
        super().__init__()
        self.fine = nn.Sequential(block(3, 12, 2), block(12, 12))
        self.mid = nn.Sequential(block(12, 24, 2), block(24, 24))
        self.context = nn.Sequential(block(24, 40, 2), block(40, 40), block(40, 32))
        self.decode = nn.Sequential(block(56, 24), block(24, 16))
        self.head = nn.Sequential(block(28, 16), nn.Conv2d(16, 10 if ordered else 6, 1))

    def forward(self, x):
        a = self.fine(x)
        b = self.mid(a)
        c = self.context(b)
        d = self.decode(torch.cat((b, F.interpolate(c, scale_factor=2)), 1))
        return self.head(torch.cat((a, F.interpolate(d, scale_factor=2)), 1))


def load(name):
    return (np.load(ROOT / "data" / (name + ".npy"), mmap_mode="r"),
            json.loads((ROOT / "data" / (name + ".json")).read_text()))


def distort(src, mode, rng):
    if mode == "clean":
        return src
    img = src.copy()
    h, w = img.shape[:2]
    if mode in ("grid", "mixed"):
        step = int(rng.integers(10, 23))
        strength = rng.uniform(0.16, 0.48)
        grid = np.full_like(img, 255)
        grid[int(rng.integers(step))::step] = (244, 166, 99)
        grid[:, int(rng.integers(step))::step] = (244, 166, 99)
        img = cv2.addWeighted(img, 1., grid, strength, -255*strength)
    if mode == "mixed":
        gain = cv2.resize(rng.uniform(.60, 1., (3, 3)).astype(np.float32), (w, h),
                          interpolation=cv2.INTER_CUBIC)
        img = cv2.convertScaleAbs(img * gain[..., None])
    if mode in ("blur", "mixed"):
        img = cv2.GaussianBlur(img, (0, 0), rng.uniform(.65, 1.65))
    if mode == "mixed":
        noise = rng.normal(0, 5, (h,w)).astype(np.int16)
        img = np.clip(img.astype(np.int16) + noise[..., None], 0, 255).astype(np.uint8)
        img = cv2.imdecode(cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 52])[1], 1)
    return img


def tensor(images, device):
    # BGR; dark strokes are positive.
    return 1 - torch.from_numpy(np.stack(images)).to(device).permute(0,3,1,2).float() / 255


def target(ref, ordered=False):
    size = SIZE // 2
    y = np.zeros((size, size, 10 if ordered else 6), dtype=np.float32)
    xy = np.array([a[:2] for a in ref["atoms"]], dtype=np.float32) / 2
    mids = xy[np.array(ref["bonds"])].mean(1)
    for i, (u, v) in enumerate(np.vstack((xy, mids))):
        x0, x1 = max(int(u)-4, 0), min(int(u)+5, size)
        y0, y1 = max(int(v)-4, 0), min(int(v)+5, size)
        k = int(i >= len(xy))
        heat = np.exp(-((np.arange(x0, x1) - u)**2 + (np.arange(y0, y1)[:,None]-v)**2) / 2.4)
        a = y[y0:y1, x0:x1]
        a[:,:,k] = np.maximum(a[:,:,k], heat)
        if k == 0:
            ch = LABELS.index(ref["atoms"][i][2]) + 2
            a[:,:,ch] = np.maximum(a[:,:,ch], heat)
        elif ordered:
            ch = ORDERS.index(ref["orders"][i-len(xy)]) + 6
            a[:,:,ch] = np.maximum(a[:,:,ch], heat)
    return np.rint(y * 255).astype(np.uint8)


def objective(out, y):
    heat = y[:,:2]
    error = (out[:,:2].sigmoid() - heat).square() * (1 + 16*heat)
    heat_loss = error.mean((0,2,3)).sum()
    weights = y[:,2:6]**2
    ce = -(weights * F.log_softmax(out[:,2:6], dim=1)).sum() / weights.sum().clamp(min=1)
    total = heat_loss + .035*ce
    if out.shape[1] == 10:
        # Rare multiple bonds should contribute even when carbon rings dominate.
        mass = y[:,6:]**2 * y.new_tensor([1.,2.,6.,1.]).view(1,4,1,1)
        order_loss = -(mass * F.log_softmax(out[:,6:], dim=1)).sum() / mass.sum().clamp(min=1)
        total = total + .03*order_loss
    return total
