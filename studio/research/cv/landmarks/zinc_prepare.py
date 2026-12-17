"""Prepare the public corpus on CPU once. Volume stores compressed sequential chunks."""
from pathlib import Path
import modal

here = Path(__file__).resolve().parent
app = modal.App("pharmacraft-zinc-images")
volume = modal.Volume.from_name("pharmacraft-retrieval-v1", create_if_missing=True)
image = (modal.Image.debian_slim(python_version="3.11")
         .apt_install("libexpat1","libxrender1","libxext6","libglib2.0-0")
         .pip_install("pillow==11.2.1","numpy==1.26.4","rdkit==2025.3.6","opencv-python-headless==4.11.0.86")
         .add_local_file(here/"data/zinc.csv","/root/zinc.csv")
         .add_local_file(here/"large_data.py","/root/large_data.py"))


@app.function(image=image, cpu=2, memory=4096, timeout=3600, retries=0,
              max_containers=1, volumes={"/vol":volume})
def prepare_zinc():
    import json
    import os
    import shutil
    import sys
    import time
    import zlib
    import hashlib
    from pathlib import Path
    import numpy as np
    sys.path.insert(0,"/root")
    from large_data import prepare
    data = Path("/tmp/structures")
    saved = Path("/vol/zinc")
    saved.mkdir(parents=True,exist_ok=True)
    if (saved/"ready.json").exists():
        return (saved/"ready.json").read_text()
    assert hashlib.sha256(Path("/root/zinc.csv").read_bytes()).hexdigest()=="35e3f1a52b1badc0697e373d73a18ad773f415936ff992f4c6baa2e067b3e6ae"
    start=time.time()
    def snapshot():
        state=json.loads((data/"progress.json").read_text())
        for name,num in state["written"].items():
            if not num:
                continue
            array=np.load(data/f"{name}.npy",mmap_mode="r")
            for i in range(0,num,4096):
                dst=saved/f"{name}-{i:06}.zlib"
                if dst.is_file():
                    continue
                block=array[i:min(i+4096,num)]
                tmp=dst.with_suffix(".part")
                tmp.write_bytes(zlib.compress(memoryview(block),1))
                os.replace(tmp,dst)
            del array
        for src in data.glob("*.json"):
            shutil.copyfile(src,saved/src.name)
        volume.commit()
        print("Data",state["written"],"elapsed",round(time.time()-start),flush=True)
    print("Reading ZINC250K and grouping stereochemical variants",flush=True)
    counts=prepare("/root/zinc.csv",data,checkpoint=snapshot)
    (saved/"ready.json").write_text(json.dumps(counts))
    volume.commit()
    return json.dumps(counts)
