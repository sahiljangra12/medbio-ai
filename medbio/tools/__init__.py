"""Tool registry: what the model may call, and how each call is run."""

from __future__ import annotations

from typing import Callable

from .chembl import get_drug_mechanism
from .clinicaltrials import get_trial, search_trials
from .openfda import SECTIONS, get_drug_label
from .pubmed import search_pubmed
from .variants import get_gnomad_frequency, search_clinvar


def _schema(name: str, description: str, properties: dict, required: list[str]) -> dict:
    return {"name": name, "description": description,
            "input_schema": {"type": "object", "properties": properties, "required": required}}


TOOL_SCHEMAS: list[dict] = [
    _schema(
        "search_pubmed",
        "Search PubMed for peer-reviewed biomedical literature and return titles, journals, "
        "years, publication types and abstracts. Use PubMed syntax to focus the search, e.g. "
        "'randomized controlled trial[pt]', 'meta-analysis[pt]', 'systematic review[pt]', "
        "date ranges like 2022:2026[dp]. Run several focused searches instead of one broad one.",
        {"query": {"type": "string", "description": "PubMed search term"},
         "max_results": {"type": "integer", "description": "1-25, default 8"},
         "sort": {"type": "string", "enum": ["relevance", "pub_date"]}},
        ["query"]),
    _schema(
        "search_trials",
        "Search ClinicalTrials.gov for registered clinical trials by condition, intervention "
        "and/or free text. Returns NCT number, status, phase, enrollment, sponsor and primary "
        "outcomes. A registry entry describes a trial's design; it is not evidence of efficacy "
        "unless results are published.",
        {"condition": {"type": "string"}, "intervention": {"type": "string"},
         "term": {"type": "string", "description": "free text, e.g. a sponsor or acronym"},
         "status": {"type": "array", "items": {"type": "string"},
                    "description": "e.g. ['RECRUITING'] or ['COMPLETED']"},
         "max_results": {"type": "integer", "description": "1-25, default 10"}},
        []),
    _schema(
        "get_trial",
        "Full record of one trial by NCT number: summary, eligibility criteria, design, "
        "primary and secondary outcomes.",
        {"nct_id": {"type": "string", "description": "e.g. NCT03819153"}},
        ["nct_id"]),
    _schema(
        "get_drug_label",
        "Sections of a drug's current US FDA prescribing information (label): boxed warning, "
        "indications, contraindications, warnings, interactions, dosage, adverse reactions. "
        "The label is the authoritative source for approved use and safety statements.",
        {"drug_name": {"type": "string", "description": "generic or brand name"},
         "sections": {"type": "array", "items": {"type": "string", "enum": sorted(SECTIONS)}}},
        ["drug_name"]),
    _schema(
        "get_drug_mechanism",
        "ChEMBL record for a drug: ChEMBL ID, highest development phase, first approval "
        "year and curated mechanisms of action with their targets.",
        {"drug_name": {"type": "string"}},
        ["drug_name"]),
    _schema(
        "search_clinvar",
        "ClinVar clinical-significance records for a human genetic variant or gene. Query "
        "with an HGVS name, an rsID, or 'GENE[gene] AND pathogenic[clinsig]'. Always report "
        "the review status alongside the classification.",
        {"query": {"type": "string"},
         "max_results": {"type": "integer", "description": "1-20, default 5"}},
        ["query"]),
    _schema(
        "get_gnomad_frequency",
        "Population allele frequency of one variant in gnomAD v4 (GRCh38), given as "
        "chrom-pos-ref-alt, e.g. 17-43124027-ACT-A.",
        {"variant_id": {"type": "string"}},
        ["variant_id"]),
]

TOOL_FUNCTIONS: dict[str, Callable[..., dict]] = {
    "search_pubmed": search_pubmed,
    "search_trials": search_trials,
    "get_trial": get_trial,
    "get_drug_label": get_drug_label,
    "get_drug_mechanism": get_drug_mechanism,
    "search_clinvar": search_clinvar,
    "get_gnomad_frequency": get_gnomad_frequency,
}

__all__ = ["TOOL_SCHEMAS", "TOOL_FUNCTIONS"]
