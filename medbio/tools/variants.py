"""Human genetic variants: clinical significance (ClinVar) and population
frequency (gnomAD)."""

from __future__ import annotations

import re

from ..http import HttpClient, default_client
from .pubmed import EUTILS, _ncbi_params

GNOMAD = "https://gnomad.broadinstitute.org/api"
VARIANT_ID = re.compile(r"^(?:chr)?([0-9]{1,2}|X|Y|MT?)-([0-9]+)-([ACGT]+)-([ACGT]+)$", re.I)

GNOMAD_QUERY = """
query Variant($variantId: String!, $dataset: DatasetId!) {
  variant(variantId: $variantId, dataset: $dataset) {
    variant_id
    rsids
    exome { ac an homozygote_count }
    genome { ac an homozygote_count }
    transcript_consequences { gene_symbol major_consequence hgvsc hgvsp is_canonical }
  }
}
"""


def search_clinvar(query: str, max_results: int = 5, http: HttpClient | None = None) -> dict:
    """ClinVar records for a variant or gene.

    ``query`` is ClinVar search syntax: an HGVS name
    (``NM_007294.4(BRCA1):c.68_69del``), an rsID (``rs80357906``) or a gene
    with filters (``BRCA1[gene] AND pathogenic[clinsig]``).
    """
    http = http or default_client()
    found = http.get_json(f"{EUTILS}/esearch.fcgi", {
        "db": "clinvar", "term": query, "retmax": max(1, min(int(max_results), 20)),
        "retmode": "json", **_ncbi_params(),
    })["esearchresult"]
    ids = found.get("idlist", [])
    records = []
    if ids:
        summary = http.get_json(f"{EUTILS}/esummary.fcgi", {
            "db": "clinvar", "id": ",".join(ids), "retmode": "json", **_ncbi_params(),
        })["result"]
        for uid in ids:
            rec = summary.get(uid)
            if not rec:
                continue
            germline = rec.get("germline_classification") or {}
            records.append({
                "clinvar_accession": rec.get("accession", ""),
                "title": rec.get("title", ""),
                "genes": [g.get("symbol", "") for g in rec.get("genes", [])],
                "classification": germline.get("description", ""),
                "review_status": germline.get("review_status", ""),
                "last_evaluated": germline.get("last_evaluated", ""),
                "conditions": [t.get("trait_name", "") for t in germline.get("trait_set", [])][:8],
                "molecular_consequences": rec.get("molecular_consequence_list", []),
            })
    # ClinVar's text search can rank a different variant of the same gene first,
    # so records whose name starts with the query go to the front.
    wanted = query.strip().lower()
    records.sort(key=lambda r: not r["title"].lower().startswith(wanted))
    return {"source": "ClinVar", "query": query,
            "total_matches": int(found.get("count", 0)), "records": records}


def get_gnomad_frequency(variant_id: str, dataset: str = "gnomad_r4",
                         http: HttpClient | None = None) -> dict:
    """Allele frequency of one variant in gnomAD.

    ``variant_id`` is chrom-pos-ref-alt on GRCh38 for gnomad_r4, e.g.
    ``17-43124027-ACT-A``.
    """
    match = VARIANT_ID.match(variant_id.strip())
    if not match:
        raise ValueError("variant_id must look like 17-43124027-ACT-A (chrom-pos-ref-alt)")
    vid = "-".join(part.upper() for part in match.groups())
    http = http or default_client()
    data = http.post_json(GNOMAD, {"query": GNOMAD_QUERY,
                                   "variables": {"variantId": vid, "dataset": dataset}})
    variant = (data.get("data") or {}).get("variant")
    if not variant:
        reason = "; ".join(e.get("message", "") for e in data.get("errors", [])) or "not found"
        return {"source": "gnomAD", "records": [],
                "note": f"{vid} not in {dataset} ({reason}). Absence from gnomAD means the "
                        "variant is very rare or was not callable, not that it is harmful."}
    ac = an = hom = 0
    for part in ("exome", "genome"):
        block = variant.get(part) or {}
        ac += block.get("ac") or 0
        an += block.get("an") or 0
        hom += block.get("homozygote_count") or 0
    canonical = [c for c in variant.get("transcript_consequences") or [] if c.get("is_canonical")]
    return {"source": "gnomAD", "records": [{
        "gnomad_variant_id": variant["variant_id"],
        "dataset": dataset,
        "rsids": variant.get("rsids") or [],
        "allele_count": ac,
        "allele_number": an,
        "allele_frequency": (ac / an) if an else None,
        "homozygotes": hom,
        "consequences": [{k: c.get(k) for k in ("gene_symbol", "major_consequence", "hgvsc", "hgvsp")}
                         for c in canonical[:3]],
    }]}
