"""Build teaching fixtures and inspect the pinned FreeSolv snapshot; no network."""

import hashlib
import json
from collections import Counter
from pathlib import Path

from fastapi.testclient import TestClient
from rdkit import Chem, rdBase

from chem_engine.main import app

ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / "data" / "pharmacraft-v1"


def save(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")


catalog = json.loads((DATA / "processed/catalog.json").read_text())
by_name = {r["name"]: r for r in catalog}
lessons = [
    (
        "01",
        "Из чего состоит молекула",
        ["paracetamol"],
        "Найдите C, N, O; объясните, почему часть H не нарисована.",
        ["formula", "heavyAtomCount"],
    ),
    (
        "02",
        "Изменение функциональной группы",
        ["salicylic acid", "aspirin"],
        "Сравните фенольную OH и её ацетилированную форму; "
        "предскажите изменение HBD, затем проверьте.",
        ["hBondDonors", "hBondAcceptors", "molecularWeight", "tpsa"],
    ),
    (
        "03",
        "Похожие названия, разные свойства",
        ["caffeine", "theophylline"],
        "Сравните структуры и найдите изменение числа доноров водородной связи.",
        ["hBondDonors", "molecularWeight", "logP"],
    ),
    (
        "04",
        "Полярность и липофильность",
        ["paracetamol", "ibuprofen"],
        "Сравните TPSA и Crippen logP. Объясните, почему это разные характеристики.",
        ["tpsa", "logP"],
    ),
    (
        "05",
        "Разные типы атомов",
        ["diclofenac", "fluconazole", "dapsone"],
        "Найдите Cl, F, S; сравните формулы, не выводя клиническую эффективность.",
        ["formula", "molecularWeight", "tpsa"],
    ),
    (
        "06",
        "Заданная и незаданная стереохимия",
        ["naproxen", "atenolol"],
        "Посмотрите обозначения stereo: какие центры заданы, какие не заданы в исходной записи?",
        ["formula", "molecularWeight"],
    ),
    (
        "07",
        "Похожий каркас и дополнительная OH",
        ["ampicillin", "amoxicillin"],
        "Сопоставьте структуры и изменения HBD/TPSA; проверьте сохранение stereo при экспорте.",
        ["hBondDonors", "tpsa", "molecularWeight"],
    ),
    (
        "08",
        "Размер и сложность",
        ["aspirin", "erythromycin"],
        "Сравните число тяжёлых атомов, колец и вращаемых связей; измерьте время отображения.",
        ["heavyAtomCount", "ringCount", "rotatableBonds"],
    ),
]
items = []
for ident, title, names, prompt, fields in lessons:
    refs = [by_name[n] for n in names]
    items.append(
        {
            "id": ident,
            "titleRu": title,
            "promptRu": prompt,
            "moleculeIds": [r["id"] for r in refs],
            "metrics": fields,
            "calculatedAnswerData": {
                r["name"]: {f: r["calculated"][f] for f in fields} for r in refs
            },
            "reviewStatus": "draft_requires_chemistry_educator_review",
            "answerProvenance": f"RDKit {rdBase.rdkitVersion}",
            "notes": (
                "Comparison of structures, not a synthesis procedure. "
                "Atom mapping is not implemented."
            ),
        }
    )
save(DATA / "processed/lessons.json", items)

cases = [
    ("empty", "", "reject", "empty input"),
    ("whitespace", " ", "reject", "blank input"),
    ("text", "not-a-molecule(", "reject", "syntax"),
    ("open-ring", "C1CC", "reject", "unclosed ring"),
    ("open-branch", "CC(", "reject", "unclosed branch"),
    ("carbon-five", "C(C)(C)(C)(C)C", "reject", "valence"),
    ("oxygen-three", "CO(C)C", "reject", "neutral oxygen valence"),
    ("wildcard", "*", "unsupported", "undefined atom"),
    ("embedded-wildcard", "CC*", "unsupported", "undefined atom"),
    ("salt", "CC(=O)[O-].[Na+]", "explicit_policy", "multiple fragments"),
    ("isotope", "[13CH4]", "explicit_policy", "isotope"),
    ("radical", "[CH3]", "explicit_policy", "radical"),
    ("trailing-name", "CC arbitrary-name", "explicit_policy", "parser accepts name suffix"),
    ("charged", "C[NH3+]", "accept", "valid formal charge"),
    ("aromatic", "c1ccccc1", "accept", "aromatic ring"),
    ("stereo-r", "C[C@H](O)C(=O)O", "accept", "specified stereo"),
    ("stereo-s", "C[C@@H](O)C(=O)O", "accept", "opposite stereo"),
    ("too-long", "C" * 2001, "reject", "API length limit"),
]
client = TestClient(app, raise_server_exceptions=False)
fixtures = []
for ident, smiles, policy, reason in cases:
    response = client.post("/properties", json={"smiles": smiles})
    body = response.json()
    # Do not replicate a 2001-character input in the response metadata.
    fixtures.append(
        {
            "id": ident,
            "smiles": smiles,
            "proposedPolicy": policy,
            "reason": reason,
            "observedHttpStatus": response.status_code,
            "observedErrorShape": list(body) if response.status_code != 200 else None,
            "policyImplemented": response.status_code >= 400
            if policy in ("reject", "unsupported")
            else response.status_code == 200
            if policy == "accept"
            else None,
        }
    )
save(DATA / "processed/validation-cases.json", fixtures)

base = ROOT / "data/external/freesolv"
manifest = json.loads((base / "source-manifest.json").read_text())
for f in manifest["files"]:
    assert hashlib.sha256((base / f["file"]).read_bytes()).hexdigest() == f["sha256"]
raw = json.loads((base / "database.json").read_text())
processed = []
invalid = []
for ident, record in sorted(raw.items()):
    mol = Chem.MolFromSmiles(record["smiles"])
    if mol is None:
        invalid.append(ident)
        continue
    processed.append(
        {
            "id": ident,
            "name": record.get("iupac"),
            "smiles": record["smiles"],
            "inchiKey": Chem.MolToInchiKey(mol),
            "functionalGroups": record.get("groups", []),
            "experimentalHydrationFreeEnergyKcalMol": record["expt"],
            "experimentalUncertaintyKcalMol": record["d_expt"],
            "experimentalReference": record.get("expt_reference"),
            "sourceNotes": record.get("notes"),
            "use": "research_extension_not_medicine_catalog",
        }
    )
save(base / "normalized.json", processed)
keys = Counter(r["inchiKey"] for r in processed)
save(
    base / "quality-report.json",
    {
        "inputRecords": len(raw),
        "parsedRecords": len(processed),
        "invalidIds": invalid,
        "uniqueInchiKeys": len(keys),
        "duplicateInchiKeys": {k: v for k, v in keys.items() if v > 1},
        "functionalGroupCounts": dict(
            Counter(g for r in processed for g in r["functionalGroups"]).most_common()
        ),
        "rdkitVersion": rdBase.rdkitVersion,
        "sourceCommit": manifest["commit"],
        "limitations": [
            "Hydration free energy is not solubility, logP or logD.",
            "Some uncertainties were assigned by source authors; preserve sourceNotes.",
            "Not a dataset of 642 approved medicines; not used as a descriptor ground truth.",
        ],
    },
)
print(
    "lessons",
    len(items),
    "validation cases",
    len(fixtures),
    "FreeSolv parsed",
    len(processed),
    "invalid",
    invalid,
)
