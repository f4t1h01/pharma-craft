import pytest
from fastapi.testclient import TestClient

from chem_engine.main import app
from chem_engine.properties import InvalidMoleculeError, calculate_properties

PARACETAMOL = "CC(=O)Nc1ccc(O)cc1"

client = TestClient(app)


def test_paracetamol_properties():
    p = calculate_properties(PARACETAMOL)
    assert p.formula == "C8H9NO2"
    assert p.molecular_weight == pytest.approx(151.165, abs=0.01)
    assert p.h_bond_donors == 2
    assert p.h_bond_acceptors == 2
    assert p.tpsa == pytest.approx(49.33, abs=0.01)
    assert p.formal_charge == 0


def test_invalid_valence_is_rejected():
    # carbon with 5 bonds
    with pytest.raises(InvalidMoleculeError):
        calculate_properties("C(C)(C)(C)(C)C")


def test_unparseable_smiles_is_rejected():
    with pytest.raises(InvalidMoleculeError):
        calculate_properties("not-a-molecule(")


def test_http_properties_uses_camel_case():
    r = client.post("/properties", json={"smiles": PARACETAMOL})
    assert r.status_code == 200
    body = r.json()
    assert body["formula"] == "C8H9NO2"
    assert "logP" in body and "hBondDonors" in body


def test_http_invalid_smiles_returns_422():
    r = client.post("/properties", json={"smiles": "C(C)(C)(C)(C)C"})
    assert r.status_code == 422
    assert r.json()["detail"]["error"] == "invalid_smiles"
