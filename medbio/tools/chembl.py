"""Drug identity, development phase and mechanism of action from ChEMBL."""

from __future__ import annotations

from ..http import HttpClient, default_client

BASE = "https://www.ebi.ac.uk/chembl/api/data"


def get_drug_mechanism(drug_name: str, http: HttpClient | None = None) -> dict:
    """ChEMBL's record for a drug: ID, highest phase, mechanisms and targets."""
    http = http or default_client()
    hits = http.get_json(f"{BASE}/molecule/search.json",
                         {"q": drug_name.strip(), "limit": 5}).get("molecules", [])
    if not hits:
        return {"source": "ChEMBL", "records": [], "note": f"no ChEMBL molecule for {drug_name!r}"}
    want = drug_name.strip().lower()
    exact = [m for m in hits if (m.get("pref_name") or "").lower() == want]
    mol = (exact or hits)[0]
    chembl_id = mol["molecule_chembl_id"]
    mechs = http.get_json(f"{BASE}/mechanism.json",
                          {"molecule_chembl_id": chembl_id, "limit": 20}).get("mechanisms", [])
    return {"source": "ChEMBL", "records": [{
        "chembl_id": chembl_id,
        "name": mol.get("pref_name", ""),
        "molecule_type": mol.get("molecule_type", ""),
        "max_phase": mol.get("max_phase"),
        "first_approval": mol.get("first_approval"),
        "black_box_warning": bool(mol.get("black_box_warning")),
        "mechanisms": [{
            "mechanism": m.get("mechanism_of_action", ""),
            "action_type": m.get("action_type", ""),
            "target_chembl_id": m.get("target_chembl_id", ""),
        } for m in mechs],
    }]}
