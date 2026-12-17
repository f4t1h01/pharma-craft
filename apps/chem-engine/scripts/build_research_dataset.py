"""Download a small PubChem snapshot; rebuild derived artifacts offline with --offline."""

import argparse
import hashlib
import json
import time
from datetime import UTC, datetime
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

from rdkit import Chem, rdBase
from rdkit.Chem import AllChem

from chem_engine.properties import calculate_properties

ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / "data" / "pharmacraft-v1"
FIELDS = (
    "MolecularFormula,MolecularWeight,CanonicalSMILES,IsomericSMILES,InChIKey,"
    "IUPACName,XLogP,TPSA,HBondDonorCount,HBondAcceptorCount,RotatableBondCount,"
    "HeavyAtomCount,Charge"
)
# Editorial groups describe teaching topics, not therapeutic recommendations.
GROUPS = {
    "intro": ["paracetamol", "aspirin", "ibuprofen", "caffeine", "nicotinamide"],
    "acids-esters": [
        "salicylic acid",
        "benzoic acid",
        "naproxen",
        "ketoprofen",
        "methyl salicylate",
    ],
    "nitrogen-heterocycles": [
        "lidocaine",
        "benzocaine",
        "theophylline",
        "metronidazole",
        "isoniazid",
    ],
    "halogens-sulfur": [
        "diclofenac",
        "fluconazole",
        "chloramphenicol",
        "sulfamethoxazole",
        "dapsone",
    ],
    "stereochemistry": ["levodopa", "ascorbic acid", "amoxicillin", "ampicillin", "atenolol"],
    "complexity": ["hydrocortisone", "dexamethasone", "erythromycin", "azithromycin", "folic acid"],
}


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def fetch(name, offline):
    path = DATA / "raw" / "pubchem" / (name.replace(" ", "-") + ".json")
    meta = path.with_suffix(".meta.json")
    if path.exists() and meta.exists():
        payload = path.read_bytes()
        provenance = json.loads(meta.read_text())
        if hashlib.sha256(payload).hexdigest() != provenance["sha256"]:
            raise ValueError(f"Raw checksum mismatch: {name}")
        return json.loads(payload), provenance
    if offline:
        raise FileNotFoundError(path)
    url = f"https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/{quote(name)}/property/{FIELDS}/JSON"
    for attempt in range(4):
        time.sleep(0.6)
        try:
            req = Request(url, headers={"User-Agent": "PharmaCraft-educational-research/0.1"})
            with urlopen(req, timeout=45) as response:
                payload = response.read()
            parsed = json.loads(payload)
            if len(parsed["PropertyTable"]["Properties"]) != 1:
                raise ValueError(f"Ambiguous name, curate CID manually: {name}")
            provenance = {
                "url": url,
                "retrievedAt": datetime.now(UTC).isoformat(),
                "sha256": hashlib.sha256(payload).hexdigest(),
            }
            path.write_bytes(payload)
            write_json(meta, provenance)
            return parsed, provenance
        except HTTPError as exc:
            if exc.code not in (429, 500, 502, 503, 504) or attempt == 3:
                raise
            time.sleep(min(int(exc.headers.get("Retry-After", "2")), 30) + 2**attempt)
        except (URLError, TimeoutError):
            if attempt == 3:
                raise
            time.sleep(2**attempt)
    raise RuntimeError(name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true")
    args = parser.parse_args()
    records, comparisons = [], []
    seen = set()
    for group, names in GROUPS.items():
        for name in names:
            payload, provenance = fetch(name, args.offline)
            ref = payload["PropertyTable"]["Properties"][0]
            smiles = ref.get("SMILES") or ref.get("IsomericSMILES")
            if not smiles:
                raise ValueError(f"Missing stereochemical SMILES: {name}")
            mol = Chem.MolFromSmiles(smiles)
            if (
                mol is None
                or not mol.GetNumAtoms()
                or any(a.GetAtomicNum() == 0 for a in mol.GetAtoms())
            ):
                raise ValueError(f"Unsupported structure: {name}")
            key = Chem.MolToInchiKey(mol)
            if key != ref["InChIKey"]:
                raise ValueError(f"Identity mismatch: {name}: {key} != {ref['InChIKey']}")
            if key in seen:
                raise ValueError(f"Duplicate: {name}")
            seen.add(key)
            calculated = calculate_properties(smiles).model_dump(by_alias=True)
            record = {
                "id": f"pubchem-{ref['CID']}",
                "name": name,
                "teachingGroup": group,
                "pubchemCid": ref["CID"],
                "sourceUrl": f"https://pubchem.ncbi.nlm.nih.gov/compound/{ref['CID']}",
                "sourceSmiles": smiles,
                "inchiKey": key,
                "reference": ref,
                "calculated": calculated,
                "rdkitVersion": rdBase.rdkitVersion,
                "fragmentCount": len(Chem.GetMolFrags(mol)),
                "stereocenters": [
                    {"atomIndex": i, "assignment": label}
                    for i, label in Chem.FindMolChiralCenters(mol, includeUnassigned=True)
                ],
                "provenance": provenance,
            }
            records.append(record)
            # These thresholds cover displayed precision, not a claim of experimental accuracy.
            comparison = {
                "id": record["id"],
                "name": name,
                "formulaMatch": calculated["formula"] == ref["MolecularFormula"],
                "chargeMatch": calculated["formalCharge"] == ref["Charge"],
                "massAbsDifference": round(
                    abs(calculated["molecularWeight"] - float(ref["MolecularWeight"])), 6
                ),
                "tpsaAbsDifference": round(abs(calculated["tpsa"] - ref["TPSA"]), 6),
                "donorDifference": calculated["hBondDonors"] - ref["HBondDonorCount"],
                "acceptorDifference": calculated["hBondAcceptors"] - ref["HBondAcceptorCount"],
                "rotatableBondDifference": calculated["rotatableBonds"] - ref["RotatableBondCount"],
                "logPMethodDifference": round(calculated["logP"] - ref["XLogP"], 6)
                if "XLogP" in ref
                else None,
            }
            comparisons.append(comparison)
            print(f"{name}: CID {ref['CID']}, identity verified", flush=True)
    output = DATA / "processed"
    write_json(output / "catalog.json", records)
    write_json(output / "comparisons.json", comparisons)
    with Chem.SDWriter(str(output / "structures-2d.sdf")) as writer:
        for record in records:
            mol = Chem.MolFromSmiles(record["sourceSmiles"])
            AllChem.Compute2DCoords(mol)
            mol.SetProp("_Name", record["name"])
            mol.SetProp("PUBCHEM_CID", str(record["pubchemCid"]))
            mol.SetProp("SOURCE_URL", record["sourceUrl"])
            mol.SetProp("COORDINATE_PROVENANCE", f"RDKit {rdBase.rdkitVersion}; Compute2DCoords")
            writer.write(mol)
    # Verify SDF round-trip identity including specified stereochemistry.
    roundtrip = list(Chem.SDMolSupplier(str(output / "structures-2d.sdf")))
    assert len(roundtrip) == len(records)
    assert all(
        m is not None and Chem.MolToInchiKey(m) == r["inchiKey"]
        for m, r in zip(roundtrip, records, strict=True)
    )
    report = {
        "recordCount": len(records),
        "uniqueInchiKeys": len(seen),
        "identityMatches": len(records),
        "sdfRoundtripMatches": len(roundtrip),
        "formulaMatches": sum(c["formulaMatch"] for c in comparisons),
        "chargeMatches": sum(c["chargeMatch"] for c in comparisons),
        "massWithin0_02": sum(c["massAbsDifference"] <= 0.02 for c in comparisons),
        "tpsaWithin0_1": sum(c["tpsaAbsDifference"] <= 0.1 for c in comparisons),
        "donorMatches": sum(c["donorDifference"] == 0 for c in comparisons),
        "acceptorMatches": sum(c["acceptorDifference"] == 0 for c in comparisons),
        "rotatableBondMatches": sum(c["rotatableBondDifference"] == 0 for c in comparisons),
        "groups": {g: len(n) for g, n in GROUPS.items()},
        "limitations": [
            "PubChem fields are computed references, not experimental ground truth.",
            "Crippen logP and PubChem XLogP use different methods.",
            "Teaching groups are editorial; chemistry instructor review is pending.",
        ],
    }
    write_json(output / "quality-report.json", report)
    files = sorted(p for p in DATA.rglob("*") if p.is_file() and p.name != "manifest.json")
    write_json(
        DATA / "manifest.json",
        {
            "datasetVersion": "0.1.0",
            "createdForDate": "2026-10-08",
            "rdkitVersion": rdBase.rdkitVersion,
            "files": [
                {
                    "path": str(p.relative_to(DATA)),
                    "sha256": hashlib.sha256(p.read_bytes()).hexdigest(),
                    "bytes": p.stat().st_size,
                }
                for p in files
            ],
        },
    )
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
