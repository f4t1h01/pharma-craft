from fastapi import FastAPI, HTTPException

from chem_engine.models import HealthResponse, MoleculeProperties, MoleculeRequest
from chem_engine.properties import InvalidMoleculeError, calculate_properties

app = FastAPI(title="PharmaCraft chem-engine", version="0.0.0")


@app.get("/health", response_model=HealthResponse, response_model_by_alias=True)
def health() -> HealthResponse:
    return HealthResponse()


@app.post("/properties", response_model=MoleculeProperties, response_model_by_alias=True)
def properties(req: MoleculeRequest) -> MoleculeProperties:
    try:
        return calculate_properties(req.smiles)
    except InvalidMoleculeError as e:
        raise HTTPException(
            status_code=422, detail={"error": "invalid_smiles", "message": str(e)}
        ) from e
