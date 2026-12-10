"""Scientific and API contract checks. Run python engine/test_engine.py."""
import json
import unittest
from pathlib import Path

from fastapi.testclient import TestClient
from rdkit import DataStructs, Chem
from science import FINGERPRINT
from server import app

BASE = Path(__file__).resolve().parent
CLIENT = TestClient(app)


class EngineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        script = (BASE.parent / "dist/data/drugs.js").read_text()
        cls.dataset = json.loads(script.removeprefix("window.PHARMA_DATA=").strip().removesuffix(";"))
        cls.base = cls.dataset["drugs"][0]
        cls.edit = cls.dataset["variants"][0]

    def test_provenance_and_shapes(self):
        drugs = self.dataset["drugs"]
        variants = self.dataset["variants"]
        self.assertEqual(len(drugs), len({drug["cid"] for drug in drugs}))
        self.assertEqual({v["sourceId"] for v in variants}, {d["id"] for d in drugs})
        for record in drugs + variants:
            atoms = record["atoms"]
            self.assertGreater(len(atoms), 1, record["id"])
            self.assertIn("<svg", record["svg"])
            self.assertTrue(all(0 <= i < len(atoms) and 0 <= j < len(atoms)
                                for i, j, _ in record["bonds"]))
            self.assertTrue(all(0 <= bit < 2048 for bit in record["fp"]))
            self.assertEqual(len({tuple(a[k] for k in ("x","y","z")) for a in atoms}), len(atoms))
        self.assertEqual(sum(d["id"] == "paracetamol" for d in drugs), 1)
        self.assertEqual(len(drugs), 40)

    def test_showcase(self):
        response = CLIENT.post("/api/compare", json={"original": self.base["smiles"],
                                                     "modified": self.edit["smiles"]})
        self.assertEqual(response.status_code, 200)
        result = response.json()
        self.assertEqual(result["original"]["formula"], "C8H9NO2")
        self.assertEqual(result["modified"]["formula"], "C8H8ClNO")
        self.assertAlmostEqual(result["similarity"], 0.64)
        self.assertAlmostEqual(result["deltas"]["tpsa"], -20.23)
        self.assertAlmostEqual(result["deltas"]["mw"], 18.446)
        fps = [FINGERPRINT.GetFingerprint(Chem.MolFromSmiles(d["smiles"]))
               for d in (self.base, self.edit)]
        self.assertAlmostEqual(DataStructs.TanimotoSimilarity(*fps), result["similarity"])
        self.assertTrue(result["original"]["lipinski"]["pass"])

    def test_invalid_and_unsupported(self):
        for smiles in ["", "   ", "C1CC", "C(C)(C)(C)(C)C", "CC ethanol", "CC*",
                       "CC.O", "[CH3]", "C" * 101]:
            with self.subTest(smiles=smiles):
                result = CLIENT.post("/api/analyze", json={"smiles": smiles})
                self.assertEqual(result.status_code, 422)
        result = CLIENT.post("/api/compare", json={"original": "CC", "modified": "C1CC"})
        self.assertEqual(result.status_code, 422)

    def test_alert_and_legacy(self):
        alert = CLIENT.post("/api/analyze", json={"smiles": "Oc1ccccc1O"}).json()
        self.assertTrue(alert["pains"])
        self.assertTrue(alert["alertAtoms"])
        response = CLIENT.post("/properties", json={"smiles": self.base["smiles"]})
        self.assertEqual(response.json()["formula"], "C8H9NO2")
        self.assertIn("molecularWeight", response.json())
        self.assertEqual(len(CLIENT.get("/api/library").json()), 40)
        self.assertEqual(CLIENT.get("/api/health").status_code, 200)


if __name__ == "__main__":
    unittest.main()


def test_telemetry_reports_route_percentiles():
    from fastapi.testclient import TestClient
    from server import app
    client = TestClient(app)
    for _ in range(5):
        assert client.post("/api/analyze", json={"smiles": "CC(=O)Nc1ccc(O)cc1"}).status_code == 200
    client.post("/api/analyze", json={"smiles": "not a molecule"})
    data = client.get("/api/telemetry").json()
    route = next(r for r in data["routes"] if r["route"] == "/api/analyze")
    assert route["count"] >= 6 and route["errors"] == 0
    assert 0 < route["p50ms"] <= route["p95ms"] <= route["maxMs"]
    assert data["cache"]["hits"] >= 4
