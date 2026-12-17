"""Run a matched pair of scratch training jobs sequentially on one L4."""
from pathlib import Path
import modal

root = Path(__file__).resolve().parent
app = modal.App("pharmacraft-landmarks")
image = (modal.Image.debian_slim(python_version="3.11")
         .pip_install("torch==2.6.0", "numpy==1.26.4", "opencv-python-headless==4.11.0.86"))
for file in ["train.py","model.py","runs/training.zip"]:
    image = image.add_local_file(root/file,"/root/vision/"+Path(file).name)


@app.function(image=image, gpu="L4", cpu=2, memory=4096, timeout=1800, retries=0, max_containers=1)
def run_gpu(epochs: int, ordered: bool, repeats: bool):
    import json
    import sys
    import zipfile
    import torch
    from pathlib import Path
    import cv2
    sys.path.insert(0,"/root/vision")
    from train import train
    with zipfile.ZipFile("/root/vision/training.zip") as z:
        for stem in ("train","train_perspective","val"):
            for ext in ("npy","json"):
                z.extract(f"data/{stem}.{ext}","/root/vision")
    env = dict(gpu=torch.cuda.get_device_name(), torch=str(torch.__version__), cuda=torch.version.cuda,
               opencv=cv2.__version__, epochs=epochs)
    print(env,flush=True)
    output = {}
    jobs = [("ordered",1183)] if ordered else [("standard",1183),("perspective",1183)]
    if repeats:
        jobs = [("balanced",1183),("ordered-2281",2281),("balanced-2281",2281),
                ("ordered-3797",3797),("balanced-3797",3797)]
        ordered = True
    for name,seed in jobs:
        print("Training", name,flush=True)
        out = Path("/tmp/results") / name
        train(epochs,16,"cuda",seed,out,2,perspective=name=="perspective",ordered=ordered,balanced=name.startswith("balanced"))
        output[name] = {f:(out/f).read_bytes() for f in ["best.pt","history.json"]}
        output[name]["environment.json"] = json.dumps(dict(env,variant=name,seed=seed),indent=2).encode()
    return output


@app.local_entrypoint()
def main(epochs: int = 14, ordered: bool = False, repeats: bool = False):
    if not 1 <= epochs <= 30:
        raise ValueError("Choose between 1 and 30 epochs.")
    out = root/"runs"/"modal"
    if (out/("balanced" if repeats else "ordered" if ordered else "standard")/"best.pt").is_file():
        raise FileExistsError("Archive the prior GPU run first.")
    results = run_gpu.remote(epochs,ordered,repeats)
    for variant, files in results.items():
        (out/variant).mkdir(parents=True,exist_ok=True)
        for key,value in files.items():
            (out/variant/key).write_bytes(value)
    print("Checkpoints and training logs:", out)
