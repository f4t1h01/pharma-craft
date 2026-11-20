"""Generate the browser library and audit the project acceptance criteria."""
import json
from decimal import Decimal
from pathlib import Path

from rdkit import Chem, rdBase
from rdkit.Chem import rdMolDescriptors
from science import analyze, image_2d, validated_molecule

BASE = Path(__file__).resolve().parent
DATA = BASE.parent / "dist" / "data"

# Instructional examples mirror the live editor's atom substitution.
DEMO = (
    ("chloro", "4′-Chloroacetanilide", "Replace OH with Cl", "CC(=O)Nc1ccc(Cl)cc1", "Cl"),
    ("fluoro", "4′-Fluoroacetanilide", "Replace OH with F", "CC(=O)Nc1ccc(F)cc1", "F"),
    ("methoxy", "4′-Methoxyacetanilide", "Change OH to OCH₃", "CC(=O)Nc1ccc(OC)cc1", "[OX2]C"),
)


def transformed_example(source, pattern, element, add_atom, action):
    mol = validated_molecule(source["smiles"])
    matches = mol.GetSubstructMatches(Chem.MolFromSmarts(pattern))
    if not matches:
        return None
    original_index = matches[0][0]
    edited = Chem.RWMol(mol)
    if add_atom:
        new_index = edited.AddAtom(Chem.Atom(element))
        edited.AddBond(original_index, new_index, Chem.BondType.SINGLE)
    else:
        edited.ReplaceAtom(original_index, Chem.Atom(element))
        new_index = original_index
    Chem.SanitizeMol(edited)
    # The drawing atom indices must refer to the same order as the SMILES reader.
    smiles = Chem.MolToSmiles(edited, canonical=False)
    order = json.loads(edited.GetProp("_smilesAtomOutputOrder"))
    result = analyze(smiles, [order.index(new_index)])
    result.update(id=source["id"] + "-edit", sourceId=source["id"],
                  name=source["name"] + " analogue", category="Study variant", action=action)
    return result


def variant_for(source):
    for pattern, element, add, action in (
        ("[O;H1;+0]-[c]", "C", True, "Change phenolic OH to OCH₃"),
        ("[C;H3]-[C,N,O]", "F", True, "Change CH₃ to CH₂F"),
        ("[cH]", "F", True, "Replace aromatic H with F"),
        ("[O;H1;+0]", "C", True, "Change OH to OCH₃"),
    ):
        variant = transformed_example(source, pattern, element, add, action)
        if variant:
            return variant
    return None


def build():
    DATA.mkdir(parents=True, exist_ok=True)
    sources = json.loads((BASE / "catalog.json").read_text())
    drugs, variants, checks = [], [], []
    for source in sources:
        ref = source["ref"]
        drug = analyze(ref["SMILES"])
        # Reject inadvertently swapped CIDs, differences in stereo or missing structures.
        mol = validated_molecule(ref["SMILES"])
        assert Chem.MolToInchiKey(mol) == ref["InChIKey"], source["name"]
        drug.update(id=source["id"], name=source["name"], category=source["category"],
                    cid=ref["CID"], sourceUrl=source["sourceUrl"], retrievedAt=source["retrievedAt"],
                    reference={k: ref.get(k) for k in ("MolecularFormula", "MolecularWeight",
                                                       "XLogP", "TPSA", "InChIKey")})
        drugs.append(drug)
        if drug["id"] == "paracetamol":
            oh = mol.GetSubstructMatch(Chem.MolFromSmarts("[O;H1]-[c]"))[0]
            drug["editSvg"] = image_2d(mol, edited_atoms=[oh])
            for key, name, action, smiles, pattern in DEMO:
                variant_mol = validated_molecule(smiles)
                idx = variant_mol.GetSubstructMatch(Chem.MolFromSmarts(pattern))[0]
                result = analyze(smiles, edited_atoms=[idx])
                result.update(id="paracetamol-" + key, sourceId="paracetamol", name=name,
                              category="Study variant", action=action)
                variants.append(result)
        else:
            variant = variant_for(drug)
            if variant:
                variants.append(variant)
        diff = lambda a, b: float(abs(Decimal(str(a)) - Decimal(str(b))))
        checks.append(dict(id=drug["id"], cid=drug["cid"],
                           formulaMatch=drug["formula"] == ref["MolecularFormula"],
                           mwAbsoluteDifference=diff(drug["mw"], ref["MolecularWeight"]),
                           tpsaAbsoluteDifference=diff(drug["tpsa"], ref["TPSA"]),
                           alternateTpsaWithSandP=round(rdMolDescriptors.CalcTPSA(mol, includeSandP=True), 2),
                           logPAbsoluteDifference=diff(drug["logp"], ref["XLogP"])
                           if "XLogP" in ref else None))
    assert len({d["cid"] for d in drugs}) == len(drugs)
    logp = [c["logPAbsoluteDifference"] for c in checks if c["logPAbsoluteDifference"] is not None]
    audit = dict(count=len(checks), rdkitVersion=rdBase.rdkitVersion,
                 exactFormula=sum(c["formulaMatch"] for c in checks),
                 mwWithin001=sum(c["mwAbsoluteDifference"] <= 0.01 for c in checks),
                 tpsaWithin1=sum(c["tpsaAbsoluteDifference"] <= 1 for c in checks),
                 logPMeanAbsoluteDifference=round(sum(logp) / len(logp), 4),
                 logPSample=len(logp),
                 alternateTpsaSandPWithin1=sum(diff(c["alternateTpsaWithSandP"], s["ref"]["TPSA"]) <= 1
                                               for c, s in zip(checks, sources, strict=True)),
                 compounds=checks)
    (DATA / "validation.json").write_text(json.dumps(audit, indent=2) + "\n")
    dataset = dict(rdkitVersion=rdBase.rdkitVersion, drugs=drugs, variants=variants)
    payload = json.dumps(dataset, ensure_ascii=False, separators=(",", ":"))
    (DATA / "drugs.js").write_text("window.PHARMA_DATA=" + payload + ";\n")
    print("Library:", len(drugs), "variants:", len(variants), "3D:",
          sum(bool(d["atoms"]) for d in drugs + variants))
    print({k: v for k, v in audit.items() if k != "compounds"})


if __name__ == "__main__":
    build()
