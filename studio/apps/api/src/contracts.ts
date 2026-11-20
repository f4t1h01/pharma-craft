/**
 * API contracts shared by web, landing and api.
 * Mirrors the pydantic models in apps/chem-engine/src/chem_engine/models.py —
 * change both sides in the same PR.
 */

export interface HealthResponse {
  status: 'ok';
  service: string;
}

export interface SystemHealthResponse {
  api: HealthResponse;
  chemEngine: HealthResponse | { status: 'down'; service: 'chem-engine' };
}

export interface MoleculeRequest {
  /** SMILES string, e.g. "CC(=O)Nc1ccc(O)cc1" (paracetamol) */
  smiles: string;
}

export interface MoleculeProperties {
  canonicalSmiles: string;
  formula: string;
  /** g/mol */
  molecularWeight: number;
  formalCharge: number;
  hBondDonors: number;
  hBondAcceptors: number;
  /** Crippen logP (RDKit). Not the same method as PubChem XLogP3. */
  logP: number;
  /** Topological polar surface area, Å² */
  tpsa: number;
  rotatableBonds: number;
  ringCount: number;
  heavyAtomCount: number;
}

export interface MoleculeError {
  error: 'invalid_smiles';
  message: string;
}
