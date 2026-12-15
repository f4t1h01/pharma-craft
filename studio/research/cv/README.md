# OCSR capture-robustness experiment

Question: with MolScribe frozen, does capture-aware preprocessing raise exact-match recognition of phone-like photos over the raw photo and over generic enhancement (CLAHE)?

- `capture.py`: phone-capture simulator. Factors: tilt, blur, light, noise, texture, and combined.
- `preprocess.py`: the three input pipelines (raw, generic, capture).
- `run.py`: runner. Results go to a CSV and an interrupted run resumes from it.
- `analyze.py`: 95% bootstrap CIs, exact McNemar test and the figure.
- `Dockerfile`: CPU image with MolScribe and its checkpoint.

## Setup

You need Docker and about 2 GB of free memory; no GPU. The image pins Python 3.10, PyTorch 2.1.2 (CPU), OpenCV 4.9.0, RDKit 2023.9.6 and MolScribe, and downloads the checkpoint `swin_base_char_aux_1m.pth` from Hugging Face (`yujieq/MolScribe`).

Data, both already in this repository:

| File | Content | Source |
|---|---|---|
| `../../engine/catalog.json` | 40 reference drugs | PubChem |
| `../solubility/delaney-processed.csv` | ESOL compounds | Delaney 2004, via MoleculeNet |

There are no photographs to download: the simulator generates every image from a SMILES string.

Key settings:

| Setting | Value |
|---|---|
| Test split | 40 drugs + 80 ESOL molecules (10-40 heavy atoms, at least one ring) |
| Dev split | 20 ESOL molecules, disjoint from test by InChIKey; 8 were processed |
| Split seed | 2026 |
| Photo seed | `crc32("molecule id\|condition")`, so all pipelines get the same photo |
| Primary metric | exact match of RDKit canonical SMILES, stereochemistry included |
| Intervals | 95% percentile bootstrap, 5,000 resamples of molecules |
| Model | MolScribe Swin-B, frozen |

## Reproduce

Run from `studio/research/cv` (bash; in PowerShell use `${PWD}`):

```
docker build -t pharmacraft-ocsr .
mkdir -p data
cp ../../engine/catalog.json ../solubility/delaney-processed.csv data/
```

**Tables and tests from the saved predictions (seconds).** Rewrites `results/summary.json` from `results/test.csv`:

```
docker run --rm -v "$PWD":/work pharmacraft-ocsr python analyze.py results/test.csv
```

**Full experiment from scratch (about 1 min per molecule on CPU).** Use a new output folder: the runner resumes from an existing CSV, so with the default `results/` it would find all 120 molecules done and compute nothing.

```
docker run --rm --cpus 3 --memory 2g -e THREADS=3 -v "$PWD":/work pharmacraft-ocsr python run.py --split test --out results-new
docker run --rm -v "$PWD":/work pharmacraft-ocsr python analyze.py results-new/test.csv
```

Checked on 2026-12-15, outside Docker with the same library versions: the analysis reproduced `summary.json` exactly, and a fresh run of the first 6 molecules gave the same 126 of 126 predictions.

## Results
Test set: 120 molecules, 7 conditions × 3 pipelines = 2,520 predictions. Run on 2026-12-10 on a Xeon 4210R.

Pooled exact match over degraded photos:

| Pipeline | Exact match |
|---|---|
| Raw photo | 50.7% |
| Generic (CLAHE) | 39.9% |
| Capture-aware | 56.7% |

Capture-aware vs raw, paired McNemar: 125 vs 82 discordant photos, p = 0.003.

- Biggest gain: paper texture, 21.7% → 69.2%.
- Failure: blur, 30.0% → 17.5%.

Full table: `results/summary.json`.

## Extra check: pencil on notebook paper

Added after the experiment and not part of its numbers: [pencil.md](pencil.md), twelve
AI-generated pencil drawings and a step that removes notebook ruling.

## Limits

The photos are simulated; no real phone photos or hand drawings were evaluated. The simulator parameters were set by inspection. `library.*` belongs to a separate on-device search added to the app after this experiment and is not part of these results.

## Reused work and assistance

MolScribe code and checkpoint (Qian et al., 2023, MIT), RDKit, OpenCV, PyTorch, PubChem, ESOL. An AI coding assistant helped with boilerplate code, scripts and language editing under the team's direction.
