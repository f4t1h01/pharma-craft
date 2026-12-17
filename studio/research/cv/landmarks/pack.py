"""Only ship train/validation views to the remote trainer."""
from pathlib import Path
import zipfile
root = Path(__file__).resolve().parent
(root / "runs").mkdir(exist_ok=True)
with zipfile.ZipFile(root / "runs/training.zip","w",zipfile.ZIP_DEFLATED,compresslevel=2) as z:
    for stem in ("train","val","train_perspective"):
        for ext in ("npy","json"):
            path = f"data/{stem}.{ext}"
            z.write(root / path,path)
