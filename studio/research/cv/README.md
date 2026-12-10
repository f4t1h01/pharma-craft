# OCSR capture-robustness experiment

Question: with MolScribe frozen, does capture-aware preprocessing raise exact-match recognition of phone-like photos over the raw photo and over generic enhancement (CLAHE)?

- `capture.py`: phone-capture simulator. Factors: tilt, blur, light, noise, texture, and combined.
- `preprocess.py`: the three input pipelines (raw, generic, capture).
- `run.py`: runner. Results go to a CSV and an interrupted run resumes from it.
- `analyze.py`: 95% bootstrap CIs, exact McNemar test and the figure.
- `Dockerfile`: CPU image with MolScribe and its checkpoint.

## Reproduce (CPU, ~1 min per molecule)
```
docker build -t pharmacraft-ocsr .
mkdir data
cp ../../engine/catalog.json ../solubility/delaney-processed.csv data/
docker run --rm --cpus 3 --memory 2g -e THREADS=3 -v $PWD:/work pharmacraft-ocsr python run.py --split test
docker run --rm -v $PWD:/work pharmacraft-ocsr python analyze.py results/test.csv
```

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
