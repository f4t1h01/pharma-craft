"""RDKit calculations for the library, live editor, and pair comparison."""
from hashlib import sha256

from rdkit import Chem
from rdkit.Chem import AllChem, Crippen, FilterCatalog, QED, rdDepictor, rdFingerprintGenerator
from rdkit.Chem.Draw import rdMolDraw2D

from chem_engine.properties import calculate_properties, InvalidMoleculeError, parse_smiles

FINGERPRINT = rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=2048)
PARAMS = FilterCatalog.FilterCatalogParams()
PARAMS.AddCatalog(FilterCatalog.FilterCatalogParams.FilterCatalogs.PAINS)
PAINS = FilterCatalog.FilterCatalog(PARAMS)
NUMERIC = ("mw", "logp", "tpsa", "hbd", "hba", "rotors", "rings", "heavy", "qed")
PALETTE = {
    -1: (0.87, 0.89, 0.96), 6: (0.87, 0.89, 0.96), 7: (0.50, 0.66, 1),
    8: (1, 0.46, 0.51), 9: (0.45, 0.91, 0.70), 15: (0.98, 0.64, 0.38),
    16: (1, 0.80, 0.38), 17: (0.48, 0.93, 0.66), 35: (0.99, 0.56, 0.38),
}


def validated_molecule(smiles):
    if not isinstance(smiles, str) or not smiles.strip() or len(smiles) > 2000:
        raise InvalidMoleculeError("Enter a SMILES string between 1 and 2,000 characters.")
    clean = smiles.strip()
    if any(c.isspace() for c in clean) or "|" in clean:
        raise InvalidMoleculeError("Enter one SMILES without a name or CXSMILES annotation.")
    mol = parse_smiles(clean)
    if mol.GetNumAtoms() > 100 or len(Chem.GetMolFrags(mol)) != 1:
        raise InvalidMoleculeError("Use a single connected structure with up to 100 atoms.")
    if any(a.GetAtomicNum() == 0 for a in mol.GetAtoms()):
        raise InvalidMoleculeError("Replace wildcard atoms with an element.")
    if any(a.GetNumRadicalElectrons() for a in mol.GetAtoms()):
        raise InvalidMoleculeError("Unpaired electrons are outside this editor's model.")
    return mol


def image_2d(mol, alert_atoms=(), edited_atoms=()):
    graph = Chem.Mol(mol)
    rdDepictor.Compute2DCoords(graph)
    draw = rdMolDraw2D.MolDraw2DSVG(420, 260)
    options = draw.drawOptions()
    options.clearBackground = False
    options.padding = 0.12
    options.bondLineWidth = 2.2
    options.setAtomPalette(PALETTE)
    options.setSymbolColour(PALETTE[6])
    colors = {i: (0.62, 0.30, 0.12) for i in alert_atoms}
    colors.update({i: (0.28, 0.34, 0.71) for i in edited_atoms})
    rdMolDraw2D.PrepareAndDrawMolecule(draw, graph, highlightAtoms=list(colors),
                                      highlightBonds=[], highlightAtomColors=colors)
    draw.FinishDrawing()
    svg = draw.GetDrawingText()
    return svg[svg.index("<svg"):]


def conformer(mol):
    structure = Chem.AddHs(mol)
    params = AllChem.ETKDGv3()
    params.randomSeed = 2026
    params.timeout = 3
    params.maxIterations = 65
    for random_coordinates in (False, True):
        params.useRandomCoords = random_coordinates
        if AllChem.EmbedMolecule(structure, params) >= 0:
            break
    else:
        return [], [], "unavailable"
    coordinates = structure.GetConformer()
    atoms = []
    for atom in structure.GetAtoms():
        pos = coordinates.GetAtomPosition(atom.GetIdx())
        atoms.append(dict(e=atom.GetSymbol(), x=round(pos.x, 4),
                          y=round(pos.y, 4), z=round(pos.z, 4)))
    bonds = [[b.GetBeginAtomIdx(), b.GetEndAtomIdx(), b.GetBondTypeAsDouble()]
             for b in structure.GetBonds()]
    return atoms, bonds, "ETKDGv3"


def rule_result(checks, permitted=0):
    violated = [label for label, fails in checks if fails]
    return {"pass": len(violated) <= permitted, "violations": violated}


def analyze(smiles, edited_atoms=()):
    mol = validated_molecule(smiles)
    # Preserve atom order for highlighted edits and for 2D/3D correspondence.
    p = calculate_properties(smiles)
    alerts = PAINS.GetMatches(mol)
    alert_atoms = sorted({pair.target for entry in alerts for match in entry.GetFilterMatches(mol)
                          for pair in match.atomPairs})
    atoms, bonds, method = conformer(mol)
    return dict(
        id="edit-" + sha256(p.canonical_smiles.encode()).hexdigest()[:16],
        name="Edited structure", category="User edit", cid=None,
        smiles=p.canonical_smiles, formula=p.formula, mw=p.molecular_weight,
        logp=p.log_p, tpsa=p.tpsa, hbd=p.h_bond_donors, hba=p.h_bond_acceptors,
        rotors=p.rotatable_bonds, rings=p.ring_count, heavy=p.heavy_atom_count,
        charge=p.formal_charge, qed=round(QED.qed(mol), 6),
        lipinski=rule_result([("MW > 500 Da", p.molecular_weight > 500),
                               ("logP > 5", Crippen.MolLogP(mol) > 5),
                               ("HBD > 5", p.h_bond_donors > 5),
                               ("HBA > 10", p.h_bond_acceptors > 10)], permitted=1),
        veber=rule_result([("Rotatable bonds > 10", p.rotatable_bonds > 10),
                            ("TPSA > 140 Å²", p.tpsa > 140)]),
        pains=[e.GetDescription() for e in alerts], alertAtoms=alert_atoms,
        fp=list(FINGERPRINT.GetFingerprint(mol).GetOnBits()),
        svg=image_2d(mol, alert_atoms, edited_atoms),
        atoms=atoms, bonds=bonds, conformerMethod=method,
    )


def compare(original, modified):
    a, b = set(original["fp"]), set(modified["fp"])
    union = a | b
    return dict(original=original, modified=modified,
                similarity=len(a & b) / len(union) if union else 1.0,
                deltas={k: round(modified[k] - original[k], 6) for k in NUMERIC})
