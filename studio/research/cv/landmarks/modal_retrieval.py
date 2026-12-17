"""One detached job with a persistent clock, saved checkpoints and a frozen final test."""
from pathlib import Path
import modal

root = Path(__file__).resolve().parent
app = modal.App("pharmacraft-image-smiles")
vol = modal.Volume.from_name("pharmacraft-retrieval-v1")
image = (modal.Image.debian_slim(python_version="3.11")
         .pip_install("torch==2.6.0", "numpy==1.26.4")
         .add_local_file(root/"retrieval.py","/root/retrieval.py"))


@app.function(image=image, gpu="A100-40GB", cpu=(2,2), memory=(12288,12288), timeout=36000, retries=0,
              max_containers=1, volumes={"/vol":vol})
def train_retrieval():
    import time
    import sys
    import torch
    from pathlib import Path
    sys.path.insert(0,"/root")
    from retrieval import fit
    source=Path("/vol/zinc")
    target=Path("/vol/retrieval")
    if not (source/"ready.json").exists():
        raise RuntimeError("ZINC is not ready")
    target.mkdir(exist_ok=True)
    if (target/"final.json").exists():
        print("Already finished",flush=True)
        return
    # Under 10 hours from the first attempt, leaving time for loading, final test and export.
    expiry=target/"deadline.txt"
    if not expiry.exists():
        expiry.write_text(str(time.time()+35400))
        vol.commit()
    deadline=float(expiry.read_text())
    if time.time()>deadline:
        return
    print("Device",torch.cuda.get_device_name(0),"Dataset", (source/"ready.json").read_text(),flush=True)
    torch.backends.mha.set_fastpath_enabled(False)
    return fit(source,target,vol.commit,deadline,epochs=64)
