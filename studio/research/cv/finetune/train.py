"""Fine-tune MolScribe on hand-drawn structures and score it on held-out drawers.

Arms get the same number of images; only what the images look like differs:
  generic    printed depictions with MolScribe's own augmentation (what a default fine-tune does)
  hand       our hand-drawn synthesizer, half of it photographed on paper
  hand_real  the same plus real drawings by the 14 training drawers
  hand_clean ablation: the synthesizer without the paper/photo stage
"""
import argparse
import csv
import json
import math
import random
import time
from pathlib import Path

import cv2
import numpy as np
import torch
from molscribe import MolScribe
from molscribe.chemistry import convert_graph_to_smiles
from molscribe.dataset import bms_collate, get_transforms
from molscribe.loss import Criterion
from rdkit import Chem, RDLogger
from torch.utils.data import DataLoader, IterableDataset

import handdrawn as hd

RDLogger.DisableLog("rdApp.*")
cv2.setNumThreads(0)
HERE = Path(__file__).parent
DRAWINGS = HERE / "data/DECIMER_HDM_Dataset_Images"
MIX = {  # source -> share of the batch
    "generic": {"printed": 1.0},
    "hand": {"printed": .2, "drawn": .4, "drawn_photo": .4},
    "hand_real": {"printed": .15, "drawn": .25, "drawn_photo": .3, "real": .2, "real_photo": .1},
    "hand_clean": {"printed": .2, "drawn": .8},
}


def canonical(smiles, stereo=True):
    mol = Chem.MolFromSmiles(smiles) if smiles else None
    return Chem.MolToSmiles(mol, isomericSmiles=stereo) if mol else None


def split_rows(*names):
    return [r for r in csv.DictReader(open(HERE / "split.csv", encoding="utf-8")) if r["split"] in names]


def held_out():
    """Molecules that must never be trained on: test, val, unknown author, the site's drugs."""
    smiles = [r["smiles"] for r in split_rows("test", "val", "unknown")]
    catalog = HERE / "data/catalog.json"
    if catalog.exists():
        smiles += [item["ref"]["SMILES"] for item in json.loads(catalog.read_text(encoding="utf-8"))]
    return {canonical(s, False) for s in smiles} - {None}


def real_label(smiles):
    """Edges for a drawing whose atom positions are unknown; -100 where the picture may differ."""
    mol = hd.parse(smiles)
    if mol is None or mol.GetNumAtoms() < 2:
        return None
    flat = Chem.Mol(mol)  # same atoms, aromaticity perceived
    Chem.SetAromaticity(flat)
    edges = np.zeros((mol.GetNumAtoms(),) * 2, dtype=np.int64)
    centres = {i for i, _ in Chem.FindMolChiralCenters(mol, useLegacyImplementation=False)}
    for i in centres:  # these often get a drawn H that the label does not mention
        atom = mol.GetAtomWithIdx(i)
        if atom.GetTotalNumHs() == 1 and all(n.IsInRing() for n in atom.GetNeighbors()):
            return None
    for bond in mol.GetBonds():
        i, j = bond.GetBeginAtomIdx(), bond.GetEndAtomIdx()
        twin = flat.GetBondBetweenAtoms(i, j)
        kind = int(bond.GetBondTypeAsDouble())
        if twin.GetIsAromatic() or (kind == 1 and centres & {i, j}):
            kind = -100  # either Kekule form; or which bond carries the wedge
        edges[i, j] = edges[j, i] = kind
    return edges


class Mixture(IterableDataset):
    """Endless stream of freshly drawn pictures; nothing is stored, nothing repeats exactly."""

    def __init__(self, arm, tokenizer, pool, seed=0):
        self.mix, self.tokenizer, self.pool, self.seed = MIX[arm], tokenizer, pool, seed
        self.blocked = held_out()
        self.real = []
        if any(k.startswith("real") for k in self.mix):
            for row in split_rows("train"):
                edges = real_label(row["smiles"])
                if edges is not None and canonical(row["smiles"], False) not in self.blocked:
                    self.real.append((row["id"], row["smiles"], edges))
        self.printed = get_transforms(384, augment=True)
        self.plain = get_transforms(384, augment=False)

    def picture(self, source, rng):
        if source.startswith("real"):
            name, smiles, edges = rng.choice(self.real)
            image = cv2.cvtColor(cv2.imread(str(DRAWINGS / f"{name}.png")), cv2.COLOR_BGR2RGB)
            h, w = image.shape[:2]
            s = min(1, 900 / max(h, w))
            image = cv2.resize(image, (int(w * s * rng.uniform(.85, 1.15)) + 1, int(h * s * rng.uniform(.85, 1.15)) + 1),
                               interpolation=cv2.INTER_AREA)
            h, w = image.shape[:2]
            turn = cv2.getRotationMatrix2D((w / 2, h / 2), rng.gauss(0, 4), rng.uniform(.88, 1))
            image = cv2.warpAffine(image, turn, (w, h), borderValue=(255, 255, 255))
            if rng.random() < .3:  # thinner or thicker pen
                kernel = np.ones((2, 2), np.uint8)
                image = cv2.erode(image, kernel) if rng.random() < .6 else cv2.dilate(image, kernel)
            points = None
        else:
            smiles = hd.vary(rng.choice(self.pool), rng)
            if canonical(smiles, False) in self.blocked:
                return None
            item = (hd.draw_clean if source == "printed" else hd.draw_molecule)(smiles, rng)
            if item is None:
                return None
            image, smiles, points, edges = item
        if source.endswith("_photo"):
            image, points = hd.photograph(image, points, rng)
        return image, smiles, points, edges, (self.printed if source == "printed" else self.plain)

    def sample(self, rng):
        source = rng.choices(list(self.mix), list(self.mix.values()))[0]
        item = self.picture(source, rng)
        if item is None:
            return None
        image, smiles, points, edges, transform = item
        out = transform(image=image, keypoints=[] if points is None else points.tolist())
        coords = None if points is None else (np.array(out["keypoints"])[:, :2] / 384).clip(0, 1)
        label, atoms = self.tokenizer.smiles_to_sequence(smiles, coords, mask_ratio=1 if coords is None else 0)
        if len(label) > 480 or len(atoms) != len(edges):
            return None
        ref = {"chartok_coords": torch.LongTensor(label), "atom_indices": torch.LongTensor(atoms),
               "edges": torch.from_numpy(edges)}
        return 0, out["image"], ref

    def __iter__(self):
        worker = torch.utils.data.get_worker_info()
        seed = self.seed * 1000 + (worker.id if worker else 0)
        rng = random.Random(seed)
        random.seed(seed), np.random.seed(seed)  # albumentations uses the global generators
        while True:
            try:
                item = self.sample(rng)
            except Exception as error:  # one odd molecule must not stop a paid run
                print("skipped:", repr(error)[:160], flush=True)
                item = None
            if item is not None:
                yield item


def load_pool(size=300_000, seed=0):
    path = HERE / "data/pubchem/train_1m.csv"
    rows = [r["SMILES"] for r in csv.DictReader(open(path, encoding="utf-8"))
            if int(r["num_atoms"]) <= 45 and "." not in r["SMILES"]]
    return random.Random(seed).sample(rows, min(size, len(rows)))


def evaluate(model, rows, batch=32):
    """Exact match against the published SMILES, with and without stereo."""
    model.encoder.eval(), model.decoder.eval()
    out = []
    for k in range(0, len(rows), batch):
        part = rows[k:k + batch]
        images = [cv2.cvtColor(cv2.imread(str(DRAWINGS / f"{r['id']}.png")), cv2.COLOR_BGR2RGB) for r in part]
        for row, read in zip(part, model.predict_images(images, return_confidence=True, batch_size=batch)):
            guess, flat = canonical(read["smiles"]), canonical(read["smiles"], False)
            out.append({"id": row["id"], "split": row["split"], "person": row["person"],
                        "exact": int(guess is not None and guess == canonical(row["smiles"])),
                        "exact_no_stereo": int(flat is not None and flat == canonical(row["smiles"], False)),
                        "valid": int(guess is not None), "confidence": round(float(read["confidence"]), 4),
                        "prediction": read["smiles"][:500]})
    return out


def summary(results):
    return {k: round(100 * sum(r[k] for r in results) / max(len(results), 1), 2) for k in ("exact", "exact_no_stereo", "valid")}


def save_csv(results, path):
    with open(path, "w", newline="\n", encoding="utf-8") as file:
        writer = csv.DictWriter(file, list(results[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(results)


def train(arm, checkpoint, out, steps, batch=32, lr=1e-4, seed=0, workers=8, val_every=1000, val_limit=None,
          pool_size=300_000, remat=True, on_save=lambda: None, log_every=50):
    """Returns the log; keeps the checkpoint with the best validation drawers score."""
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    torch.manual_seed(seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = MolScribe(str(checkpoint), device=device, num_workers=max(1, workers))
    states = torch.load(checkpoint, map_location="cpu")["args"]
    args = model._get_args(states)
    args.label_smoothing = 0.1
    model.encoder.transformer.layers.apply(lambda m: setattr(m, "use_checkpoint", remat) if hasattr(m, "use_checkpoint") else None)
    criterion = Criterion(args, model.tokenizer).to(device)
    parameters = [*model.encoder.parameters(), *model.decoder.parameters()]
    optimizer = torch.optim.AdamW(parameters, lr=lr, weight_decay=1e-6)
    warmup = max(1, min(500, steps // 10))
    schedule = torch.optim.lr_scheduler.LambdaLR(optimizer, lambda s: min((s + 1) / warmup, 1) * (
        .02 + .98 * .5 * (1 + math.cos(math.pi * min(1, max(0, s - warmup) / max(1, steps - warmup))))))
    scaler = torch.cuda.amp.GradScaler(enabled=device.type == "cuda")
    log, best, first = [], -1.0, 1
    if (out / "last.pth").exists():  # the rented machine was taken away: go on from the last validation
        saved = torch.load(out / "last.pth", map_location="cpu")
        model.encoder.load_state_dict(saved["encoder"]), model.decoder.load_state_dict(saved["decoder"])
        optimizer.load_state_dict(saved["optimizer"]), schedule.load_state_dict(saved["schedule"])
        scaler.load_state_dict(saved["scaler"])
        log, best, first = saved["log"], saved["best"], saved["step"] + 1
        print("resumed after step", saved["step"], flush=True)
    data = Mixture(arm, model.tokenizer["chartok_coords"], load_pool(pool_size), seed + 100 * first - 100)
    print(arm, "real drawings:", len(data.real), "held-out molecules:", len(data.blocked), flush=True)
    loader = iter(DataLoader(data, batch_size=batch, num_workers=workers, collate_fn=bms_collate, pin_memory=device.type == "cuda",
                             prefetch_factor=4 if workers else None, persistent_workers=workers > 0))
    val = split_rows("val")[:val_limit]
    waited, seen = 0.0, []
    start = time.time()
    for step in range(first, steps + 1):
        model.encoder.train(), model.decoder.train()
        tick = time.time()
        _, images, refs = next(loader)
        waited += time.time() - tick
        with torch.cuda.amp.autocast(enabled=device.type == "cuda"):
            features, hiddens = model.encoder(images.to(device, non_blocking=True), refs)
            losses = criterion(model.decoder(features, hiddens, refs), refs)
            loss = sum(losses.values())
        optimizer.zero_grad(set_to_none=True)
        scaler.scale(loss).backward()
        scaler.unscale_(optimizer)
        torch.nn.utils.clip_grad_norm_(parameters, 5.0)
        scaler.step(optimizer)
        scaler.update()
        schedule.step()
        seen.append([float(losses["chartok_coords"]), float(losses["edges"])])
        if step % log_every == 0 or step == steps:
            spent = time.time() - start
            entry = {"step": step, "tokens_loss": round(float(np.mean([s[0] for s in seen])), 4),
                     "edges_loss": round(float(np.mean([s[1] for s in seen])), 4),
                     "images_per_s": round(log_every * batch / spent, 1), "waiting_for_data": round(waited / spent, 2)}
            log.append(entry)
            print(json.dumps(entry), flush=True)
            seen, waited, start = [], 0.0, time.time()
        if step % val_every == 0 or step == steps:
            tick = time.time()
            results = evaluate(model, val)
            entry = {"step": step, "val": summary(results), "val_seconds": round(time.time() - tick)}
            log.append(entry)
            print(json.dumps(entry), flush=True)
            if entry["val"]["exact_no_stereo"] > best:
                best = entry["val"]["exact_no_stereo"]
                torch.save({"encoder": model.encoder.state_dict(), "decoder": model.decoder.state_dict(), "args": states},
                           out / "best.pth")
            (out / "log.json").write_text(json.dumps({"arm": arm, "seed": seed, "batch": batch, "lr": lr, "steps": steps, "log": log}, indent=1))
            if step < steps:
                torch.save({"encoder": model.encoder.state_dict(), "decoder": model.decoder.state_dict(), "optimizer": optimizer.state_dict(),
                            "schedule": schedule.state_dict(), "scaler": scaler.state_dict(), "log": log, "best": best, "step": step},
                           out / "last.tmp")
                (out / "last.tmp").replace(out / "last.pth")
            on_save()
            start = time.time()
    return log


def check_labels(count=400):
    """Rebuild each synthetic molecule from its own label the way MolScribe does after reading."""
    pool = load_pool(20_000)
    rng = random.Random(5)
    good = flat_good = done = 0
    while done < count:
        item = (hd.draw_clean if done % 4 == 0 else hd.draw_molecule)(hd.vary(rng.choice(pool), rng), rng)
        if item is None:
            continue
        image, smiles, px, edges = item
        h, w = image.shape[:2]
        symbols = [t for t in __import__("SmilesPE.pretokenizer", fromlist=["x"]).atomwise_tokenizer(smiles)
                   if t.isalpha() or t.startswith("[") or t == "*"]
        assert len(symbols) == len(px) == len(edges), smiles
        back = convert_graph_to_smiles([(px / [w, h]).tolist()], [symbols], [edges.tolist()], images=[image], num_workers=1)[0][0]
        good += canonical(back) == canonical(smiles)
        same = canonical(back, False) == canonical(smiles, False)
        flat_good += same
        if not same:
            print("differs:", smiles, "->", back)
        done += 1
    print(f"labels rebuild the molecule: {good}/{count} with stereo, {flat_good}/{count} without")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("what", choices=["labels", "tiny"])
    args = parser.parse_args()
    if args.what == "labels":
        check_labels()
    else:  # laptop smoke test: does the loss go down at all
        train("hand_real", HERE.parents[2] / "ocsr/models/swin_base_char_aux_1m.pth", HERE / "runs/tiny", steps=12,
              batch=4, workers=0, val_every=12, val_limit=4, pool_size=2000, log_every=3)
