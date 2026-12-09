"""PubMed search and abstracts through NCBI E-utilities."""

from __future__ import annotations

import os
import xml.etree.ElementTree as ET

from ..http import HttpClient, default_client

EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils"


def _ncbi_params() -> dict:
    params = {"tool": "medbio"}
    if os.environ.get("MEDBIO_EMAIL"):
        params["email"] = os.environ["MEDBIO_EMAIL"]
    if os.environ.get("NCBI_API_KEY"):
        params["api_key"] = os.environ["NCBI_API_KEY"]
    return params


def _text(node: ET.Element | None) -> str:
    return "".join(node.itertext()).strip() if node is not None else ""


def parse_pubmed_xml(xml_text: str) -> list[dict]:
    """Turn an efetch PubmedArticleSet into plain records."""
    records = []
    for art in ET.fromstring(xml_text).iter("PubmedArticle"):
        cit = art.find("MedlineCitation")
        article = cit.find("Article") if cit is not None else None
        if article is None:
            continue
        abstract_parts = []
        for part in article.iterfind("Abstract/AbstractText"):
            label = part.get("Label")
            body = _text(part)
            abstract_parts.append(f"{label}: {body}" if label else body)
        authors = []
        for au in article.iterfind("AuthorList/Author"):
            last, init = _text(au.find("LastName")), _text(au.find("Initials"))
            name = f"{last} {init}".strip() or _text(au.find("CollectiveName"))
            if name:
                authors.append(name)
        year = (_text(article.find("Journal/JournalIssue/PubDate/Year"))
                or _text(article.find("Journal/JournalIssue/PubDate/MedlineDate"))[:4])
        doi = ""
        for aid in art.iterfind("PubmedData/ArticleIdList/ArticleId"):
            if aid.get("IdType") == "doi":
                doi = _text(aid)
        pub_types = [_text(p) for p in article.iterfind("PublicationTypeList/PublicationType")]
        records.append({
            "pmid": _text(cit.find("PMID")),
            "title": _text(article.find("ArticleTitle")),
            "journal": _text(article.find("Journal/ISOAbbreviation"))
                       or _text(article.find("Journal/Title")),
            "year": year,
            "authors": authors[:6] + (["et al."] if len(authors) > 6 else []),
            "publication_types": pub_types,
            "retracted": "Retracted Publication" in pub_types,
            "doi": doi,
            "abstract": "\n".join(abstract_parts),
        })
    return records


def search_pubmed(query: str, max_results: int = 8, sort: str = "relevance",
                  http: HttpClient | None = None) -> dict:
    """Search PubMed and return records with abstracts.

    ``query`` takes full PubMed syntax, e.g.
    ``semaglutide AND "chronic kidney disease" AND randomized controlled trial[pt]``.
    """
    http = http or default_client()
    max_results = max(1, min(int(max_results), 25))
    found = http.get_json(f"{EUTILS}/esearch.fcgi", {
        "db": "pubmed", "term": query, "retmax": max_results,
        "retmode": "json", "sort": sort, **_ncbi_params(),
    })["esearchresult"]
    ids = found.get("idlist", [])
    records = []
    if ids:
        xml_text = http.get_text(f"{EUTILS}/efetch.fcgi", {
            "db": "pubmed", "id": ",".join(ids), "retmode": "xml", **_ncbi_params(),
        })
        by_id = {r["pmid"]: r for r in parse_pubmed_xml(xml_text)}
        records = [by_id[i] for i in ids if i in by_id]
    return {
        "source": "PubMed",
        "query": query,
        "query_as_run": found.get("querytranslation", ""),
        "total_matches": int(found.get("count", 0)),
        "records": records,
    }
