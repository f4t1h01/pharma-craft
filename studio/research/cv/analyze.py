"""Summarise results/test.csv: accuracy per condition and method with 95 % bootstrap CIs,
paired exact McNemar tests (capture-aware vs each baseline) and a figure."""
import csv
import json
import sys
from collections import defaultdict

import numpy as np
from scipy.stats import binomtest

ORDER = ["clean", "tilt", "blur", "light", "noise", "texture", "combined"]
METHODS = ["raw", "generic", "capture"]
rows = list(csv.DictReader(open(sys.argv[1] if len(sys.argv) > 1 else "results/test.csv")))
rng = np.random.default_rng(0)


def ci(values, n=5000):
    v = np.asarray(values, float)
    boots = v[rng.integers(0, len(v), (n, len(v)))].mean(1)
    return [round(float(v.mean()) * 100, 1), round(float(np.percentile(boots, 2.5)) * 100, 1),
            round(float(np.percentile(boots, 97.5)) * 100, 1)]


def mcnemar(a, b):
    """Exact two-sided McNemar on paired 0/1 outcomes; returns (b_only, a_only, p)."""
    a_only = sum(1 for x, y in zip(a, b) if x and not y)
    b_only = sum(1 for x, y in zip(a, b) if y and not x)
    n = a_only + b_only
    p = binomtest(b_only, n, 0.5).pvalue if n else 1.0
    return b_only, a_only, round(float(p), 4)


cell = defaultdict(dict)
for r in rows:
    cell[(r["condition"], r["method"])][r["mol_id"]] = r
mols = sorted({r["mol_id"] for r in rows})
summary = {"molecules": len(mols), "drugs": sum(m.startswith("drug:") for m in mols), "table": [], "tests": []}
for cond in ORDER:
    for m in METHODS:
        d = cell[(cond, m)]
        if not d:
            continue
        ex = [int(d[k]["exact"]) for k in mols if k in d]
        summary["table"].append({
            "condition": cond, "method": m, "n": len(ex),
            "exact": ci(ex),
            "exactGraph": ci([int(d[k]["exact_graph"]) for k in mols if k in d]),
            "tanimoto": round(float(np.mean([float(d[k]["tanimoto"]) for k in mols if k in d])), 3),
            "invalidPct": round(100 * (1 - np.mean([int(d[k]["valid"]) for k in mols if k in d])), 1),
            "prepMs": round(float(np.median([float(d[k]["prep_ms"]) for k in mols if k in d])), 1),
        })
    for base in ("raw", "generic"):
        a, b = cell[(cond, base)], cell[(cond, "capture")]
        keys = [k for k in mols if k in a and k in b]
        if keys:
            wins, losses, p = mcnemar([int(a[k]["exact"]) for k in keys], [int(b[k]["exact"]) for k in keys])
            summary["tests"].append({"condition": cond, "baseline": base, "captureWins": wins,
                                     "captureLosses": losses, "p": p})

# Degraded conditions pooled: the headline number of the paper.
for m in METHODS:
    pooled = [int(r["exact"]) for r in rows if r["method"] == m and r["condition"] != "clean"]
    summary.setdefault("pooledDegraded", {})[m] = ci(pooled)
summary["modelMsPerImage"] = round(float(np.median([float(r["model_ms"]) for r in rows])), 1)
json.dump(summary, open("results/summary.json", "w"), indent=2)

for t in summary["table"]:
    print(f"{t['condition']:9} {t['method']:8} exact {t['exact'][0]:5.1f} [{t['exact'][1]:.1f}-{t['exact'][2]:.1f}]"
          f"  graph {t['exactGraph'][0]:5.1f}  tani {t['tanimoto']:.3f}  invalid {t['invalidPct']:4.1f}%")
print("pooled degraded:", summary["pooledDegraded"])
for t in summary["tests"]:
    print("mcnemar", t)

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

fig, ax = plt.subplots(figsize=(7.2, 3.0), dpi=200)
colours = {"raw": "#9aa4b8", "generic": "#5b8cff", "capture": "#1f9e74"}
labels = {"raw": "Raw photo", "generic": "Generic enhancement", "capture": "Capture-aware (ours)"}
x = np.arange(len(ORDER))
for i, m in enumerate(METHODS):
    vals = [next(t for t in summary["table"] if t["condition"] == c and t["method"] == m) for c in ORDER]
    mean = [v["exact"][0] for v in vals]
    err = [[v["exact"][0] - v["exact"][1] for v in vals], [v["exact"][2] - v["exact"][0] for v in vals]]
    ax.bar(x + (i - 1) * 0.27, mean, 0.27, yerr=err, capsize=2, color=colours[m], label=labels[m],
           error_kw={"lw": 0.7})
ax.set_xticks(x, [c.capitalize() for c in ORDER], fontsize=8)
ax.set_ylabel("Exact match, %", fontsize=8)
ax.set_ylim(0, 100)
ax.tick_params(labelsize=8)
ax.spines[["top", "right"]].set_visible(False)
ax.legend(fontsize=7, frameon=False, ncol=3, loc="upper right")
fig.tight_layout()
fig.savefig("results/exact_by_condition.png")
