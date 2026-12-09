"""US prescribing information (drug labels) through openFDA."""

from __future__ import annotations

from ..http import HttpClient, HttpError, default_client

URL = "https://api.fda.gov/drug/label.json"
SECTIONS = {
    "boxed_warning": "boxed_warning",
    "indications": "indications_and_usage",
    "dosage": "dosage_and_administration",
    "contraindications": "contraindications",
    "warnings": "warnings",
    "warnings_and_precautions": "warnings_and_precautions",
    "adverse_reactions": "adverse_reactions",
    "drug_interactions": "drug_interactions",
    "pregnancy": "pregnancy",
    "mechanism": "mechanism_of_action",
}
MAX_CHARS = 3500


def get_drug_label(drug_name: str, sections: list[str] | None = None,
                   http: HttpClient | None = None) -> dict:
    """Selected sections of a drug's current FDA label, by generic or brand name."""
    drug_name = drug_name.strip()
    if not drug_name or '"' in drug_name:
        raise ValueError("drug_name must be a plain drug name")
    wanted = sections or ["boxed_warning", "indications", "contraindications",
                          "warnings_and_precautions", "drug_interactions"]
    unknown = [s for s in wanted if s not in SECTIONS]
    if unknown:
        raise ValueError(f"unknown sections {unknown}; choose from {sorted(SECTIONS)}")
    http = http or default_client()
    search = f'openfda.generic_name:"{drug_name}" openfda.brand_name:"{drug_name}"'
    try:
        data = http.get_json(URL, {"search": search, "limit": 1, "sort": "effective_time:desc"})
    except HttpError as exc:
        if exc.status == 404:  # openFDA answers 404 when nothing matches
            return {"source": "openFDA drug label", "records": [],
                    "note": f"no FDA label found for {drug_name!r}"}
        raise
    rec = data["results"][0]
    info = rec.get("openfda", {})
    out = {
        "label_set_id": rec.get("set_id", ""),
        "effective_date": rec.get("effective_time", ""),
        "generic_name": info.get("generic_name", []),
        "brand_name": info.get("brand_name", []),
        "manufacturer": info.get("manufacturer_name", []),
        "route": info.get("route", []),
        "sections": {},
    }
    for name in wanted:
        text = " ".join(rec.get(SECTIONS[name], []))
        if text:
            cut = len(text) > MAX_CHARS
            out["sections"][name] = text[:MAX_CHARS] + (" [truncated]" if cut else "")
    out["dailymed_url"] = (f"https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid={out['label_set_id']}"
                           if out["label_set_id"] else "")
    return {"source": "openFDA drug label", "records": [out]}
