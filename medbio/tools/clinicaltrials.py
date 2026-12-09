"""ClinicalTrials.gov API v2: search trials and read one trial's record."""

from __future__ import annotations

from ..http import HttpClient, default_client

BASE = "https://clinicaltrials.gov/api/v2"
STATUSES = {"RECRUITING", "NOT_YET_RECRUITING", "ACTIVE_NOT_RECRUITING", "COMPLETED",
            "TERMINATED", "WITHDRAWN", "SUSPENDED", "ENROLLING_BY_INVITATION", "UNKNOWN"}


def summarize_study(study: dict, full: bool = False) -> dict:
    ps = study.get("protocolSection", {})
    ident, status = ps.get("identificationModule", {}), ps.get("statusModule", {})
    design, outcomes = ps.get("designModule", {}), ps.get("outcomesModule", {})
    arms = ps.get("armsInterventionsModule", {})
    out = {
        "nct_id": ident.get("nctId", ""),
        "title": ident.get("briefTitle", ""),
        "status": status.get("overallStatus", ""),
        "phases": design.get("phases", []),
        "study_type": design.get("studyType", ""),
        "enrollment": design.get("enrollmentInfo", {}).get("count"),
        "conditions": ps.get("conditionsModule", {}).get("conditions", []),
        "interventions": [i.get("name", "") for i in arms.get("interventions", [])],
        "sponsor": ps.get("sponsorCollaboratorsModule", {}).get("leadSponsor", {}).get("name", ""),
        "start_date": status.get("startDateStruct", {}).get("date", ""),
        "primary_completion_date": status.get("primaryCompletionDateStruct", {}).get("date", ""),
        "primary_outcomes": [o.get("measure", "") for o in outcomes.get("primaryOutcomes", [])],
        "has_posted_results": bool(study.get("hasResults")),
    }
    if full:
        out["brief_summary"] = ps.get("descriptionModule", {}).get("briefSummary", "")
        out["eligibility_criteria"] = ps.get("eligibilityModule", {}).get("eligibilityCriteria", "")
        out["secondary_outcomes"] = [o.get("measure", "")
                                     for o in outcomes.get("secondaryOutcomes", [])][:15]
        out["allocation"] = design.get("designInfo", {}).get("allocation", "")
        out["masking"] = design.get("designInfo", {}).get("maskingInfo", {}).get("masking", "")
    return out


def search_trials(condition: str = "", intervention: str = "", term: str = "",
                  status: list[str] | None = None, max_results: int = 10,
                  http: HttpClient | None = None) -> dict:
    """Find registered trials by condition, intervention and/or free text."""
    if not (condition or intervention or term):
        raise ValueError("give at least one of condition, intervention or term")
    http = http or default_client()
    params: dict = {"pageSize": max(1, min(int(max_results), 25)),
                    "countTotal": "true", "format": "json"}
    if condition:
        params["query.cond"] = condition
    if intervention:
        params["query.intr"] = intervention
    if term:
        params["query.term"] = term
    if status:
        bad = [s for s in status if s.upper() not in STATUSES]
        if bad:
            raise ValueError(f"unknown status {bad}; use one of {sorted(STATUSES)}")
        params["filter.overallStatus"] = ",".join(s.upper() for s in status)
    data = http.get_json(f"{BASE}/studies", params)
    return {
        "source": "ClinicalTrials.gov",
        "total_matches": data.get("totalCount"),
        "records": [summarize_study(s) for s in data.get("studies", [])],
    }


def get_trial(nct_id: str, http: HttpClient | None = None) -> dict:
    """Full protocol summary for one NCT number."""
    nct_id = nct_id.strip().upper()
    if not (nct_id.startswith("NCT") and nct_id[3:].isdigit() and len(nct_id) == 11):
        raise ValueError(f"not an NCT number: {nct_id!r}")
    http = http or default_client()
    study = http.get_json(f"{BASE}/studies/{nct_id}", {"format": "json"})
    return {"source": "ClinicalTrials.gov", "records": [summarize_study(study, full=True)]}
