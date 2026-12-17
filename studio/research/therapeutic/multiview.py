"""Three encoders trained from scratch with symmetric contrastive learning."""
import math
import torch
from torch import nn
from torch.nn import functional as F
from retrieval import conv, Residual

D = 256


class GraphBlock(nn.Module):
    def __init__(self):
        super().__init__()
        self.norm = nn.LayerNorm(D)
        self.mix = nn.Linear(5*D, 2*D)
        self.out = nn.Linear(D, D)

    def forward(self, x, links):
        b, n, _ = x.shape
        h = self.norm(x)
        m = torch.bmm(links, h).reshape(b, 4, n, D).transpose(1, 2)
        v, gate = self.mix(torch.cat((h, m.flatten(2)), 2)).chunk(2, dim=2)
        return x + self.out(v*F.silu(gate)) / math.sqrt(8)


class GraphTower(nn.Module):
    def __init__(self):
        super().__init__()
        self.emb = nn.Embedding(32, D, padding_idx=0)
        self.blocks = nn.ModuleList(GraphBlock() for _ in range(8))
        self.fuse = nn.Sequential(nn.LayerNorm(5*D), nn.Linear(5*D, D), nn.SiLU())
        self.norm = nn.LayerNorm(D)

    def forward(self, x, adj):
        valid = x[:,:,0] != 0
        kinds = torch.arange(1,5,device=x.device)
        links = (adj[:,None] == kinds[None,:,None,None]).flatten(1,2).float()
        h = self.emb(x.long()).sum(2) / math.sqrt(5)
        layers = [h]
        for i, layer in enumerate(self.blocks):
            h = layer(h, links)
            if i%2:
                layers.append(h)
        nodes = self.fuse(torch.cat(layers, dim=2)).float()
        pooled = (nodes*valid.unsqueeze(-1)).sum(1)/valid.sum(1,keepdim=True).clamp(min=1).sqrt()
        return self.norm(pooled)


def project():
    return nn.Sequential(nn.LayerNorm(D), nn.Linear(D, 2*D), nn.GELU(), nn.Linear(2*D, D))


class MultiView(nn.Module):
    def __init__(self):
        super().__init__()
        vision = [conv(1,48,2)]
        prev = 48
        for width, count in [(64,2),(128,3),(256,4),(384,3)]:
            vision.append(conv(prev,width,2))
            vision.extend(Residual(width) for _ in range(count))
            prev = width
        self.vision = nn.Sequential(*vision, nn.AdaptiveAvgPool2d(1), nn.Flatten(), nn.Linear(prev,D))
        self.chars = nn.Embedding(128,D,padding_idx=0)
        self.pos = nn.Parameter(.02*torch.randn(1,160,D))
        self.language = nn.ModuleList(nn.TransformerEncoderLayer(
            D,8,1024,dropout=.08,activation="gelu",batch_first=True,norm_first=True) for _ in range(6))
        self.graph = GraphTower()
        self.heads = nn.ModuleList(project() for _ in range(3))
        self.fp = nn.Sequential(nn.Linear(D,512),nn.SiLU(),nn.Linear(512,2048))
        self.elements = nn.Linear(D,8)
        self.temp = nn.Parameter(torch.tensor(math.log(1/.07)))

    def image(self, x):
        return F.normalize(self.heads[0](self.vision(x)).float(),dim=1)

    def text(self, t):
        mask = t == 0
        h = self.chars(t.long()) + self.pos[:,:t.size(1)]
        for layer in self.language:
            h = layer(h,src_key_padding_mask=mask)
        avg = h.masked_fill(mask.unsqueeze(-1),0).sum(1)/(~mask).sum(1,keepdim=True).clamp(min=1)
        return F.normalize(self.heads[1](avg).float(),dim=1)

    def structure(self, x, a):
        return F.normalize(self.heads[2](self.graph(x,a)).float(),dim=1)

    def objective(self, views, packed, labels, weights):
        im, text, graph = views
        ix = torch.arange(len(im),device=im.device)
        scale = self.temp.exp().clamp(max=100)
        def pair(u,v):
            logits = scale*(u@v.T)
            return .5*(F.cross_entropy(logits,ix)+F.cross_entropy(logits.T,ix))
        match = (pair(im,text)+pair(im,graph)+pair(text,graph))/3
        target = ((packed.unsqueeze(-1)>>torch.arange(7,-1,-1,device=im.device))&1).flatten(1).float()
        fp = F.binary_cross_entropy_with_logits(self.fp(graph*16),target,pos_weight=target.new_tensor(12.))
        elems = F.binary_cross_entropy_with_logits(self.elements(im*16),labels,pos_weight=weights)
        return match + 2*fp + .5*elems


def distort(x, generator=None):
    """Simulated scan with random rotation, stretch, fading and ruled paper."""
    n,_,size,_ = x.shape
    def rand():
        return torch.rand((n,1,1,1),device=x.device,generator=generator)
    angle = (rand()-.5)*torch.where(rand()<.6,2*math.pi,.45)
    scale = 1.02+rand()*.29
    cs, sn = torch.cos(angle)*scale, torch.sin(angle)*scale
    affine = torch.cat((cs,sn+(rand()-.5)*.14,(rand()-.5)*.08,-sn,cs,(rand()-.5)*.08),1)
    grid = F.affine_grid(affine.reshape(n,2,3),x.shape,align_corners=False)
    warped = F.grid_sample(x,grid,align_corners=False)
    thickness = (rand()<.35)*rand()*.60
    warped = warped.lerp(F.max_pool2d(warped,3,1,1),thickness)
    warped = warped.lerp(F.avg_pool2d(warped,3,1,1),rand()*.92)
    axis = torch.arange(size,device=x.device)[None,None,:,None]
    lines = ((axis + 16*rand())%(10+rand()*15)<1.2).float()
    grid = (lines + lines.transpose(2,3)) * (rand()<.45) * rand()*.22
    noise = torch.randn(x.shape,device=x.device,generator=generator)*rand()*.085
    paper = rand()*.10 + (axis/size)*(rand()-.5)*.16
    photo = (warped*(.6+.6*rand())+paper+noise+grid).clamp(0,1)
    return torch.where(rand()<.12,x,photo) if generator is None else photo


def measure(image, bank, threshold=None):
    scores = image@bank.T
    top, idx = scores.topk(5,dim=1)
    hit = idx == torch.arange(len(image),device=image.device)[:,None]
    scores.fill_diagonal_(-2)
    impostor = scores.amax(dim=1)
    if threshold is None:
        threshold = float(torch.quantile(impostor,.95,interpolation="higher"))
    accept = top[:,0]>threshold
    return dict(n=len(image), hits=int(hit[:,0].sum()), top5=int(hit.any(1).sum()),
                threshold=threshold, accepted=int(accept.sum()), correct=int((accept&hit[:,0]).sum()),
                false_if_absent=int((impostor>threshold).sum()))
