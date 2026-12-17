"""Read-only progress or explicit artifact download. Does not start any GPU."""
import argparse
import json
from datetime import datetime, timezone, timedelta
from pathlib import Path
import modal

TZ = timezone(timedelta(hours=5))
ROOT = Path(__file__).resolve().parent
PREFIX = "multiview-v1"
LOCAL = ROOT / "raw" / PREFIX


def stamp(t):
    return datetime.fromtimestamp(t, TZ).isoformat(timespec="seconds")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--download", action="store_true", help="fetch logs and selected weights once training ends")
    cli.add_argument("--preview", action="store_true", help="download the current validation winner to a separate preview folder")
    args = cli.parse_args()
    if args.preview and args.download:
        cli.error("Choose --preview or --download")
    volume = modal.Volume.from_name("pharmacraft-retrieval-v1")
    names = {entry.path.rsplit("/",1)[-1]:entry.size for entry in volume.listdir(PREFIX)}

    def read(name):
        return json.loads(b"".join(volume.read_file(f"{PREFIX}/{name}")))

    if "status.json" in names:
        status = read("status.json")
        for k in ("deadline","updated"):
            status[k] = stamp(status[k])
        print(json.dumps(status,indent=2))
    else:
        print("No saved training status yet")
    if "history.json" in names:
        rows = read("history.json")
        best = max(rows,key=lambda r:r["metric"])
        print("Completed epochs",len(rows),"best epoch",best["epoch"])
        for name in ["clean_joint","scan_joint","rotated_joint"]:
            v = best["scores"][name]
            print("Validation",name,v["hits"],"/",v["n"])
    if args.preview:
        if not {"best.pt","history.json"} <= names.keys():
            cli.error("Waiting for a complete epoch")
        fetch(volume, names, {"best.pt","history.json"}, LOCAL / "preview")
        return
    if "final.json" not in names:
        print("Final report not available")
        return
    result = read("final.json")
    print(json.dumps(result,indent=2))
    if not args.download:
        return
    wanted = {"best.pt","ready.json","history.json","frozen.json","retrieval.json",
              "atc-validation.json","final.json","status.json"}
    if result["atc"]["complete"]:
        wanted.update(k+".pt" for k in result["atc"]["test"])
    fetch(volume, names, wanted, LOCAL)


def fetch(volume, names, wanted, folder):
    folder.mkdir(parents=True,exist_ok=True)
    if wanted - names.keys():
        raise FileNotFoundError(str(wanted - names.keys()))
    for name in sorted(wanted):
        dest = folder / name
        tmp = dest.with_suffix(".part")
        with tmp.open("wb") as stream:
            for chunk in volume.read_file(f"{PREFIX}/{name}"):
                stream.write(chunk)
        if tmp.stat().st_size != names[name]:
            raise IOError(name)
        tmp.replace(dest)
        print("Saved",dest)


if __name__=="__main__":
    main()
