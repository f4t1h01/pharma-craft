"""Pure RDKit calculations. No HTTP here, so everything is unit-testable."""

from rdkit import Chem, RDLogger
from rdkit.Chem import Crippen, Descriptors, Lipinski, rdMolDescriptors

from chem_engine.models import MoleculeProperties

# RDKit prints parse errors to stderr; we report them through the API instead.
RDLogger.DisableLog("rdApp.*")


class InvalidMoleculeError(ValueError):
    pass


def parse_smiles(smiles: str) -> Chem.Mol:
    """Parse and sanitize (valence/aromaticity checks). Raises InvalidMoleculeError."""
    mol = Chem.MolFromSmiles(smiles, sanitize=False)
    if mol is None:
        raise InvalidMoleculeError(f"Cannot parse SMILES: {smiles!r}")
    problems = Chem.DetectChemistryProblems(mol)
    if problems:
        raise InvalidMoleculeError("; ".join(p.Message() for p in problems))
    Chem.SanitizeMol(mol)
    return mol


def calculate_properties(smiles: str) -> MoleculeProperties:
    mol = parse_smiles(smiles)
    return MoleculeProperties(
        canonical_smiles=Chem.MolToSmiles(mol),
        formula=rdMolDescriptors.CalcMolFormula(mol),
        molecular_weight=round(Descriptors.MolWt(mol), 3),
        formal_charge=Chem.GetFormalCharge(mol),
        h_bond_donors=Lipinski.NumHDonors(mol),
        h_bond_acceptors=Lipinski.NumHAcceptors(mol),
        log_p=round(Crippen.MolLogP(mol), 3),
        tpsa=round(rdMolDescriptors.CalcTPSA(mol), 2),
        rotatable_bonds=Lipinski.NumRotatableBonds(mol),
        ring_count=rdMolDescriptors.CalcNumRings(mol),
        heavy_atom_count=mol.GetNumHeavyAtoms(),
    )
