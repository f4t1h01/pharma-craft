"""HTTP models. Mirrors packages/contracts/src/index.ts — change both sides in the same PR."""

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class HealthResponse(CamelModel):
    status: str = "ok"
    service: str = "chem-engine"


class MoleculeRequest(CamelModel):
    smiles: str = Field(min_length=1, max_length=2000)


class MoleculeProperties(CamelModel):
    canonical_smiles: str
    formula: str
    molecular_weight: float
    formal_charge: int
    h_bond_donors: int
    h_bond_acceptors: int
    log_p: float
    tpsa: float
    rotatable_bonds: int
    ring_count: int
    heavy_atom_count: int
