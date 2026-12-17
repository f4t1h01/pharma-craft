"""A bond-aware network with additive, multi-depth readout."""
import math
import torch
from torch import nn
from torch.nn import functional as F

WIDTH=128
DEPTH=4


class Message(nn.Module):
    def __init__(self):
        super().__init__()
        self.mix=nn.Linear(5*WIDTH,WIDTH)
        self.norm=nn.LayerNorm(WIDTH)

    def forward(self,h,links):
        batch,nodes,_=h.shape
        # Four adjacency matrices stacked along their row axis, one per bond type.
        messages=torch.bmm(links,h).view(batch,4,nodes,WIDTH).transpose(1,2)
        joined=torch.cat([h,messages.flatten(2)],dim=2)
        return self.norm(h+F.silu(self.mix(joined)))


class GraphNet(nn.Module):
    def __init__(self,classes=85):
        super().__init__()
        self.embedding=nn.Embedding(32,WIDTH,padding_idx=0)
        self.blocks=nn.ModuleList(Message() for _ in range(DEPTH))
        self.projection=nn.Linear((DEPTH+1)*WIDTH,WIDTH)
        self.readout=nn.Linear(WIDTH,classes)
        self.dropout=nn.Dropout(.25)

    def features(self,x,adj):
        mask=x[:,:,0]!=0
        kinds=torch.arange(1,5,device=x.device)
        links=(adj[:,None]==kinds[None,:,None,None]).flatten(1,2).float()
        h=self.embedding(x.long()).sum(2)/math.sqrt(5)
        layers=[h]
        for block in self.blocks:
            h=block(h,links)
            layers.append(h)
        nodes=F.silu(self.projection(torch.cat(layers,dim=2))).float()*mask.unsqueeze(2)
        pooled=nodes.sum(1)/mask.sum(1,keepdim=True).clamp(min=1).sqrt()
        return pooled,h,nodes

    def forward(self,x,adj):
        return self.readout(self.dropout(self.features(x,adj)[0]))


class Pretrain(nn.Module):
    def __init__(self):
        super().__init__()
        self.graph=GraphNet()
        self.atom=nn.Linear(WIDTH,12)
        self.fragments=nn.Linear(WIDTH,2048)

    def forward(self,x,adj,fp):
        # Mask every feature of the selected atom. Retain its connectivity.
        token=x[:,:,0].long()
        flag=(torch.rand(token.shape,device=x.device)<.12)&(token!=0)
        masked=torch.where(flag[:,:,None],30,x)
        pooled,h,_=self.graph.features(masked,adj)
        atom=F.cross_entropy(self.atom(h).flatten(0,1),token.masked_fill(~flag,0).flatten(),ignore_index=0)
        logits=self.fragments(pooled)
        weights=torch.where(fp>0,12.,1.)
        motif=F.binary_cross_entropy_with_logits(logits,fp,weight=weights)
        return atom+2*motif
