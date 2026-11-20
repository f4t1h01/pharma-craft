# PharmaCraft calculation service

Run the following from the project root with Python 3.12. The service hosts the workbench and exposes the chemistry endpoints at the same address.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r engine/requirements.txt
.venv/bin/python engine/server.py --host 127.0.0.1 --port 8765
```

Open [PharmaCraft on this computer](http://127.0.0.1:8765). The static workbench also ships with precomputed results for 40 reference structures and 42 study edits. The full local engine computes fresh structures and 3D conformers. In the team's existing checkout, the Python interpreter under `apps/chem-engine/.venv/bin/python` already has the pinned runtime.

## Interface

| Endpoint | Request | Result |
| --- | --- | --- |
| GET /api/health | — | Status and RDKit version |
| GET /api/library | — | 40 drugs with source SMILES, CID and record link |
| POST /api/analyze | `{"smiles":"CCO"}` | Descriptors, rules, PAINS, fingerprint, SVG, 3D model |
| POST /api/compare | `{"original":"CCO","modified":"CCCO"}` | Both results, modified-minus-original deltas and Tanimoto similarity |
| POST /properties | `{"smiles":"CCO"}` | Existing team's camelCase descriptor response |
| GET /health | — | Original service health response |

The application uses the original team's `chem_engine` package for descriptors. Additional code validates single connected molecules, creates renderings, and computes QED, PAINS and Morgan fingerprints. The extended endpoints accept at most 100 explicitly supplied atoms. Invalid structures return HTTP 422. A valid structure whose conformer generation exceeds the embedding budget retains its 2D drawing, descriptors and an empty 3D model. Interactive OpenAPI documentation is available at `/docs`.

## Reproduce the data and measurements

```sh
.venv/bin/python engine/build_data.py
.venv/bin/python -m pip install -r engine/requirements-dev.txt
.venv/bin/python engine/test_engine.py
.venv/bin/python engine/benchmark.py --count 1000 --output engine/benchmark-results.json
```

The builder verifies each reference InChIKey before computing the browser fixture and validation report. The test suite also checks the public interface, atom and bond indices, nonempty geometries, invalid inputs, known PAINS alerts and the showcase comparison against RDKit's native Tanimoto calculation.

## Calculation conventions

| Field | Model |
| --- | --- |
| Molecular weight | RDKit MolWt, average atomic mass, g/mol |
| logP | Wildman–Crippen estimate |
| TPSA | RDKit default N/O fragment contributions, Å² |
| HBD and HBA | RDKit Lipinski NumHDonors and NumHAcceptors |
| Rotatable bonds | RDKit default strict count |
| Lipinski | At most one violation among MW ≤500, logP ≤5, HBD ≤5 and HBA ≤10 |
| Veber | Rotatable bonds ≤10 and TPSA ≤140 Å² |
| QED | RDKit mean-weighted QED, 0 to 1 |
| PAINS | RDKit PAINS A, B and C. Amber highlights denote matched atoms. A match flags a possible interference pattern in a screening assay. |
| Similarity | Binary Morgan radius 2, 2,048 bits, default achiral invariants. Tanimoto equals the shared on-bits divided by the union. |
| 3D | One seeded ETKDGv3 conformer with explicit hydrogen atoms. The coordinates depict one plausible geometry, not an experimentally observed binding pose. |

For details of the models, see the [RDKit getting-started guide](https://www.rdkit.org/docs/GettingStartedInPython.html), the [RDKit TPSA implementation](https://www.rdkit.org/docs/RDKit_Book.html#implementation-of-the-tpsa-descriptor) and the [PubChem property definitions](https://pubchem.ncbi.nlm.nih.gov/docs/glossary).

## Validation against PubChem

The October 8 team snapshot supplies 30 compounds. Ten additional CID records were retrieved from PubChem on November 20, 2026. Full property snapshots, retrieval dates, and compound URLs are in `engine/catalog.json`. The 42 study edits have no reference CID and are excluded from the validation denominator. The calculation uses RDKit 2026.03.6. The per-compound output is in `dist/data/validation.json`. [PubChem PUG REST](https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest)

| Objective | Measured |
| --- | --- |
| Formula equality on all 40 | 40/40 |
| Absolute MW difference ≤0.01 g/mol on all 40 | 29/40 |
| Absolute TPSA difference ≤1 Å² on at least 36/40 | 27/40 |
| Mean absolute Crippen logP–PubChem XLogP difference | 0.6441 on 40 compounds |

For diclofenac, the published MW is given to one decimal place. Comparing that displayed precision with a three-decimal RDKit value can exceed the proposed 0.01 cutoff. Precision and atomic-weight conventions should be checked before attributing discrepancies to the code. The logP comparison measures agreement between two computational estimators. Experimental partition coefficients would answer a different validation question. [PubChem glossary](https://pubchem.ncbi.nlm.nih.gov/docs/glossary)

As a sensitivity check, adding RDKit sulfur and phosphorus terms raises the TPSA agreement count to 34/40. Ampicillin changes from 112.73 to 138.03 Å² for PubChem's 138 Å². Caffeine remains at 61.82 Å² for PubChem's 58.4 Å². The product and the headline comparison continue to use the declared default method. [RDKit TPSA](https://www.rdkit.org/docs/RDKit_Book.html#implementation-of-the-tpsa-descriptor)

## Local HTTP timing

On November 20, 2026, one client issued sequential HTTP/1.1 requests to one FastAPI worker on Apple M2 hardware with 8 GiB memory and Python 3.12.9. Timing covers request send through reading the complete JSON response, including rendering and scientific work on a cache miss. A fresh process was launched for each cold phase. The warm phase filled the 256-entry canonical-SMILES cache and alternated randomly sampled analysis and comparison calls. The library and pair set, random seed and nearest-rank percentile method are in `engine/benchmark.py`.

| Phase | Requests | Analyze p95 | Compare p95 |
| --- | --- | --- | --- |
| First use, each structure uncached | 82 analyses and 40 disjoint pairs | 88.35 ms | 162.84 ms |
| Repeated use, cache warm | 1,000 per endpoint | 1.36 ms | 1.79 ms |

The slowest uncached responses reached 1.25 s for analysis and 1.71 s for comparison. The 4 GB server in the proposal still needs its own run. The measurements cover the chemistry service on loopback. Public-network latency, a remote database, frontend rendering and concurrent users are outside the measured interval.
