from pathlib import Path
import modal

root=Path(__file__).resolve().parent
app=modal.App("pharmacraft-graph-atc")
volume=modal.Volume.from_name("pharmacraft-retrieval-v1")
cpu=(modal.Image.debian_slim(python_version="3.11")
     .apt_install("libexpat1","libxrender1","libxext6","libglib2.0-0")
     .pip_install("pillow==11.2.1","numpy==1.26.4","rdkit==2025.3.6","opencv-python-headless==4.11.0.86")
     .add_local_file(root/"graph_data.py","/root/graph_data.py")
     .add_local_file(root/"raw/block.json","/root/block.json"))


@app.function(image=cpu,cpu=(2,2),memory=(4096,4096),timeout=1400,
              retries=0,max_containers=1,volumes={"/vol":volume})
def make_graphs():
    import json
    import sys
    from pathlib import Path
    sys.path.insert(0,"/root")
    from graph_data import prepare
    target=Path("/vol/graph-atc-v1")
    target.mkdir(exist_ok=True)
    if not (target/"ready.json").exists():
        counts=prepare("/vol/zinc/train.json","/root/block.json",target/"graphs.npz")
        (target/"ready.json").write_text(json.dumps(counts))
        volume.commit()
    return (target/"ready.json").read_text()


gpu=(modal.Image.debian_slim(python_version="3.11")
     .pip_install("torch==2.6.0","numpy==1.26.4")
     .add_local_file(root/"graph_net.py","/root/graph_net.py")
     .add_local_file(root/"graph_pretrain.py","/root/graph_pretrain.py"))


@app.function(image=gpu,gpu="A100-40GB",cpu=(2,2),memory=(8192,8192),timeout=2400,
              retries=0,max_containers=1,volumes={"/vol":volume})
def learn_graphs():
    import sys
    import time
    from pathlib import Path
    sys.path.insert(0,"/root")
    from graph_pretrain import pretrain
    target=Path("/vol/graph-atc-v1")
    if not (target/"ready.json").exists():
        raise RuntimeError("Run make_graphs first")
    expiry=target/"expiry"
    if not expiry.exists():
        expiry.write_text(str(time.time()+2280))
        volume.commit()
    if time.time()>float(expiry.read_text()):
        return "Expired"
    return pretrain(target,volume.commit,float(expiry.read_text()))


finetune=(gpu.add_local_file(root/"graph_fit.py","/root/graph_fit.py")
          .add_local_file(root/"raw/atc-training.npz","/root/atc-training.npz"))


@app.function(image=finetune,gpu="A100-40GB",cpu=(2,2),memory=(8192,8192),timeout=1100,
              retries=0,max_containers=1,volumes={"/vol":volume})
def learn_classes():
    import sys
    import time
    import json
    from pathlib import Path
    sys.path.insert(0,"/root")
    from graph_fit import run
    target=Path("/vol/graph-atc-v1")
    if len(json.loads((target/"history.json").read_text()))!=6:
        raise RuntimeError("Pretraining has not finished")
    if (target/"runs.json").exists():
        return "Already complete"
    deadline=target/"class-expiry"
    if not deadline.exists():
        deadline.write_text(str(time.time()+1020))
        volume.commit()
    return run(target,"/root/atc-training.npz",volume.commit,float(deadline.read_text()))
