"""Bounded, restartable three-view experiment on the existing public ZINC cache."""
from pathlib import Path
import modal

root = Path(__file__).resolve().parent
app = modal.App("pharmacraft-multiview-v1")
volume = modal.Volume.from_name("pharmacraft-retrieval-v1")
cpu = (modal.Image.debian_slim(python_version="3.11")
       .apt_install("libexpat1","libxrender1","libxext6","libglib2.0-0")
       .pip_install("pillow==11.2.1","numpy==1.26.4","rdkit==2025.3.6","opencv-python-headless==4.11.0.86")
       .add_local_file(root/"graph_data.py", "/root/graph_data.py")
       .add_local_file(root/"raw/block.json", "/root/block.json"))


@app.function(image=cpu, cpu=(2,2), memory=(4096,4096), timeout=1200, retries=0,
              max_containers=1, volumes={"/vol":volume})
def prepare():
    import sys
    import json
    import zlib
    import hashlib
    import numpy as np
    from pathlib import Path
    sys.path.insert(0,"/root")
    from graph_data import prepare as pack, Chem, encode, FP
    cache = Path("/vol/graph-atc-v1")
    zinc = Path("/vol/zinc")
    out = Path("/vol/multiview-v1")
    out.mkdir(exist_ok=True)
    if (out/"ready.json").exists():
        return (out/"ready.json").read_text()
    blocked = set(json.loads(Path("/root/block.json").read_text()))
    strings = json.loads((zinc/"train.json").read_text())
    keep = np.array([i for i,s in enumerate(strings)
                     if hashlib.sha256(s.encode()).hexdigest() not in blocked])
    assert len(keep) == 239581 and len(keep) == json.loads((cache/"ready.json").read_text())["prepared"]
    assert len(set(strings)) == len(strings)
    # Confirm that removing 28 rows does not shift the image-to-graph pairing.
    with np.load(cache/"graphs.npz") as arrays:
        x, a, fp = [arrays[k] for k in ("x","adj","fp")]
        assert len(x) == len(a) == len(fp) == len(keep)
        changes = np.flatnonzero(np.diff(keep) > 1)
        checks = np.unique(np.r_[np.arange(0,len(keep),397),changes,changes+1,len(keep)-1])
        for j in checks:
            mol = Chem.MolFromSmiles(strings[keep[j]])
            v, w = encode(mol,56)
            assert np.array_equal(x[j],v) and np.array_equal(a[j],w)
            assert np.array_equal(fp[j],np.packbits(FP.GetFingerprintAsNumPy(mol)))
    np.save(out/"keep.npy",keep)
    report = {"train":len(keep), "checked":len(checks), "removed":len(strings)-len(keep)}
    seen = set(strings)
    (out/"empty.json").write_text("[]")
    for split in ("val","test"):
        path = zinc/(split+".json")
        rows = json.loads(path.read_text())
        assert seen.isdisjoint(rows) and len(set(rows)) == len(rows) == 4096
        seen.update(rows)
        report[split] = pack(path, out/"empty.json", out/(split+".npz"))
        assert report[split]["prepared"] == len(rows)
    for split,mode,n in (("train","mixed",24576),("val","rotated",1024),("test","rotated",1024)):
        for i in range(0,n,4096):
            path = Path("/vol/style") / f"{split}-{mode}-{i}.z"
            assert len(zlib.decompress(path.read_bytes())) == min(4096,n-i)*160**2
    (out/"ready.json").write_text(json.dumps(report))
    volume.commit()
    return report


gpu = (modal.Image.debian_slim(python_version="3.11")
       .pip_install("torch==2.6.0","numpy==1.26.4")
       .add_local_file(root.parent/"cv/landmarks/retrieval.py","/root/retrieval.py")
       .add_local_file(root/"multiview.py","/root/multiview.py")
       .add_local_file(root/"multiview_train.py","/root/multiview_train.py")
       .add_local_file(root/"raw/atc-training.npz","/root/atc-training.npz")
       .add_local_file(root/"raw/atc-test.npz","/root/atc-test.npz"))


@app.function(image=gpu, gpu="L4", cpu=(2,2), memory=(12288,12288), timeout=57600,
              retries=0, max_containers=1, volumes={"/vol":volume})
def learn():
    import sys
    import time
    from pathlib import Path
    folder = Path("/vol/multiview-v1")
    if not (folder/"ready.json").is_file():
        raise RuntimeError("Run prepare first")
    if (folder/"final.json").exists():
        return "Already finished"
    clock = folder/"deadline"
    if not clock.exists():
        clock.write_text(str(time.time()+57000))
        volume.commit()
    until = float(clock.read_text())
    if time.time()>=until-180:
        return "Expired"
    sys.path.insert(0,"/root")
    from multiview_train import run
    return run(volume.commit,until)
