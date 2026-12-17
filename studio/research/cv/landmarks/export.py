"""Bundle three trained CNNs with the offline demo. Labels never enter inference."""
from pathlib import Path
import base64
import argparse
import json
import cv2
import numpy as np
import torch
from torch.nn.utils import fuse_conv_bn_eval
from model import ROOT, load
from evaluation import samples
from predict import extract, predict, restore


def encode(model, folder):
    pars = json.loads((folder/"thresholds.json").read_text())
    net = {"atom_min": pars["atom_min"], "bond_min": pars["bond_min"], "layers":[]}
    arrays = []
    for stack in (model.fine, model.mid, model.context, model.decode, model.head):
        for m in stack:
            conv = m if isinstance(m, torch.nn.Conv2d) else fuse_conv_bn_eval(m[0],m[1])
            offset = sum(item.size for item in arrays)
            net["layers"].append([offset,conv.in_channels,conv.out_channels,conv.kernel_size[0],conv.stride[0]])
            arrays.extend([conv.bias.detach().numpy(),conv.weight.detach().permute(2,3,1,0).numpy().flatten()])
    net["weights"] = base64.b64encode(np.concatenate(arrays).astype("<f4").tobytes()).decode()
    net["history"] = json.loads((folder/"history.json").read_text())
    return net


def bundle(folder, out):
    models = {name:restore(folder/name) for name in ("standard","perspective","ordered")}
    nets = {name:encode(m,folder/name) for name,m in models.items()}
    payload = {"nets":nets,"samples": [], "cases": {}}
    reference = {name:{} for name in nets}
    cases = list(samples("demo"))
    images,refs=load("stress")
    for idx,label in [(12,"Tilt A"),(62,"Tilt B"),(17,"Tilt C")]:
        cases.append((images[idx],refs[idx],label))
    for idx,(im,r,c) in enumerate(cases):
        key = str(idx)
        payload["samples"].append(dict(id=key,name=r["key"] if idx<12 else "Tilt challenge",condition=c))
        image = "data:image/png;base64,"+base64.b64encode(cv2.imencode(".png",im)[1]).decode()
        payload["cases"][key] = dict(image=image,reference=r)
        for name,model in models.items():
            heat = predict(model,[im])[0]
            reference[name][key] = extract(heat,nets[name]["atom_min"],nets[name]["bond_min"])
    (folder/"expected_browser.json").write_text(json.dumps(reference))
    runtime = (ROOT/"browser.js").read_text().replace("/* DATA */ null",json.dumps(payload,separators=(",",":")))
    page = (ROOT/"index.html").read_text().replace("/* RUNTIME */", runtime)
    studio = ROOT.parents[2]
    catalogue = json.loads((studio/"engine/catalog.json").read_text())
    library = [{"name":r["name"],"smiles":r["ref"]["SMILES"],"formula":r["ref"]["MolecularFormula"]} for r in catalogue]
    vendor = (studio/"dist/vendor/rdkit-browser.js").read_text()
    page = page.replace("</head>","<script>"+vendor+"</script></head>")
    textmode = "const library="+json.dumps(library)+";\n"+(ROOT/"smiles.js").read_text()+"\n"+(ROOT/"textmode.js").read_text()+"\n"+(ROOT/"change.js").read_text()+"\n"+(ROOT/"pairnet.js").read_text()
    page = page.replace("/* TEXTMODE */",textmode)
    summary = {}
    for name in ("standard","perspective"):
        test = json.loads((folder/name/"test.json").read_text())
        stress = json.loads((folder/name/"stress.json").read_text())
        summary[name] = [test["model"]["all"],stress["model"]]
    summary["opencv"] = [test["baseline"]["all"],stress["baseline"]]
    ext = json.loads((folder/"external.json").read_text())
    for name in summary:
        summary[name].append(ext[name])
    summary["ordered"] = json.loads((folder/"ordered"/"scores.json").read_text())
    out.write_text(page.replace("/* METRICS */ null",json.dumps(summary)))
    print(out, out.stat().st_size)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--folder",type=Path,default=ROOT/"runs"/"modal")
    ap.add_argument("--out",type=Path,default=ROOT/"runs"/"Vision-Lab.html")
    args = ap.parse_args()
    torch.set_num_threads(2)
    bundle(args.folder,args.out)
