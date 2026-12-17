"""Deterministic, resumable ZINC drawings. Use one writer per cache directory."""
import csv
import hashlib
import json
import os
import random
from pathlib import Path

import cv2
import numpy as np
from rdkit import Chem, rdBase
from rdkit.Chem import rdMolDescriptors
from rdkit.Chem.Draw import rdMolDraw2D

SIZE = 160
SEED = 83261
CHUNK = 2048
SPLITS = ("train", "val", "test")


def _write(path, obj):
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(obj, f, separators=(",", ":"))
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def _read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def _digest(path):
    sha = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            sha.update(block)
    return sha.hexdigest()


def _split(path, folder, holdout):
    # Exact non-stereo SMILES groups are the unit of allocation. A stereo
    # variant cannot become a second retrieval candidate or cross splits.
    unique = {}
    with path.open("r", newline="", encoding="utf-8-sig") as f, rdBase.BlockLogs():
        for row in csv.DictReader(f):
            raw = (row["smiles"] or "").strip()
            if not raw or "." in raw:
                continue
            try:
                molecule = Chem.MolFromSmiles(raw)
                if molecule is None or not 7 <= molecule.GetNumHeavyAtoms() <= 55:
                    continue
                key = Chem.MolToSmiles(molecule, canonical=True, isomericSmiles=False)
                if "." not in key and key not in unique:
                    unique[key] = rdMolDescriptors.CalcMolFormula(molecule)
            except (ValueError, RuntimeError):
                continue
    keys = sorted(unique)
    if len(keys) <= 2 * holdout:
        raise ValueError(f"Only {len(keys)} distinct structures for holdout={holdout} per split")
    random.Random(SEED).shuffle(keys)
    parts = {"train": keys[2 * holdout:], "val": keys[:holdout], "test": keys[holdout:2 * holdout]}
    for split, strings in parts.items():
        _write(folder / f"{split}.json", strings)
        _write(folder / f"{split}_formula.json", [unique[s] for s in strings])
    return {name: len(strings) for name, strings in parts.items()}


def _render(smiles):
    # Reparse the canonical label, not the original stereochemical input.
    # Atom indices consequently follow the canonical SMILES traversal.
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        raise ValueError(f"Cannot reparse canonical SMILES {smiles}")
    drawer = rdMolDraw2D.MolDraw2DCairo(SIZE, SIZE)
    opts = drawer.drawOptions()
    opts.useBWAtomPalette()
    opts.padding = 0.055
    opts.bondLineWidth = 1.4
    drawer.DrawMolecule(mol)
    drawer.FinishDrawing()
    png = np.frombuffer(drawer.GetDrawingText(), np.uint8)
    img = cv2.imdecode(png, cv2.IMREAD_GRAYSCALE)
    if img is None or img.shape != (SIZE, SIZE):
        raise RuntimeError(f"Drawing failed for {smiles}")
    return img


def _valid_array(path, size):
    try:
        arr = np.load(path, mmap_mode="r", allow_pickle=False)
        return arr.shape == (size, SIZE, SIZE) and arr.dtype == np.uint8 and arr.flags.c_contiguous
    except (OSError, ValueError, EOFError):
        return False


def prepare(csv_path, cache_dir, holdout=4096, checkpoint=None):
    """Write split .npy, .json, _formula.json files and return split counts.

    checkpoint(), e.g. a Modal Volume.commit, runs with no open file handles.
    Progress advances only after a contiguous chunk has been flushed and closed.
    """
    path, folder = Path(csv_path), Path(cache_dir)
    if not isinstance(holdout, int) or holdout < 1:
        raise ValueError("holdout must be a positive integer")
    folder.mkdir(parents=True, exist_ok=True)
    fingerprint = dict(version=1, sha256=_digest(path), rdkit=rdBase.rdkitVersion,
                       size=SIZE, seed=SEED, holdout=holdout)
    progress = folder / "progress.json"
    done = folder / "done.json"
    state = _read(progress) if progress.is_file() else {}
    if state and state["config"] != fingerprint:
        raise ValueError("Data, settings or RDKit changed. Use a new cache directory.")
    if not state:
        if done.exists():
            raise ValueError("Missing progress metadata. Use a new cache directory.")
        counts = _split(path, folder, holdout)
        state = dict(config=fingerprint, counts=counts, written=dict.fromkeys(SPLITS, 0))
        _write(progress, state)
        if checkpoint:
            checkpoint()
    counts, written = state["counts"], state["written"]
    since_commit = 0
    for name in SPLITS:
        file = folder / f"{name}.npy"
        n = counts[name]
        strings = _read(folder / f"{name}.json")
        if len(strings) != n or len(_read(folder / f"{name}_formula.json")) != n:
            raise ValueError(f"Corrupt {name} index in cache")
        if not _valid_array(file, n):
            # A truncated/missing array is never treated as a completed split.
            written[name] = 0
            if done.exists():
                done.unlink()
            _write(progress, state)
            arr = np.lib.format.open_memmap(file, mode="w+", dtype=np.uint8, shape=(n, SIZE, SIZE))
            arr.flush()
            del arr
        for start in range(written[name], n, CHUNK):
            end = min(start + CHUNK, n)
            batch = np.empty((end - start, SIZE, SIZE), dtype=np.uint8)
            for j in range(start, end):
                batch[j - start] = _render(strings[j])
            arr = np.lib.format.open_memmap(file, mode="r+")
            arr[start:end] = batch
            arr.flush()
            del arr, batch
            written[name] = end
            _write(progress, state)
            since_commit += end - start
            if since_commit >= 24576 or end == n:
                print(f"Rendered {name}: {end}/{n}", flush=True)
                if checkpoint:
                    checkpoint()
                since_commit = 0
    if not done.exists():
        _write(done, state)
        if checkpoint:
            checkpoint()
    return counts
