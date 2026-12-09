"""Evidence ledger and citation check.

Every identifier a tool returns is recorded. After the model writes its
answer, each identifier it cites is checked against the ledger: a citation
the tools never returned is reported as unverified, because a language
model can produce a plausible-looking PMID that does not exist.

The check proves that a cited record was retrieved in this run. It does not
prove that the sentence beside the citation describes that record correctly.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

PATTERNS = {
    "pmid": re.compile(r"PMID:?\s*(\d{4,9})", re.I),
    "nct": re.compile(r"\b(NCT\d{8})\b", re.I),
    "chembl": re.compile(r"\b(CHEMBL\d+)\b", re.I),
    "clinvar": re.compile(r"\b([VR]CV\d{9})(?:\.\d+)?", re.I),
}
URLS = {
    "pmid": "https://pubmed.ncbi.nlm.nih.gov/{}/",
    "nct": "https://clinicaltrials.gov/study/{}",
    "chembl": "https://www.ebi.ac.uk/chembl/explore/compound/{}",
    "clinvar": "https://www.ncbi.nlm.nih.gov/clinvar/{}/",
}
LABELS = {"pmid": "PMID:{}", "nct": "{}", "chembl": "{}", "clinvar": "{}"}


@dataclass
class Source:
    kind: str
    ident: str
    title: str = ""
    detail: str = ""
    retracted: bool = False

    @property
    def label(self) -> str:
        return LABELS[self.kind].format(self.ident)

    @property
    def url(self) -> str:
        return URLS[self.kind].format(self.ident)


@dataclass
class Ledger:
    sources: dict[tuple[str, str], Source] = field(default_factory=dict)
    other: list[str] = field(default_factory=list)  # labels and gnomAD lookups

    def _add(self, kind: str, ident: str, **kw) -> None:
        ident = ident.upper() if kind != "pmid" else ident
        if ident:
            self.sources.setdefault((kind, ident), Source(kind, ident, **kw))

    def record(self, tool_result: dict) -> None:
        """Register every identifier in one tool result."""
        for rec in tool_result.get("records", []):
            if rec.get("pmid"):
                self._add("pmid", rec["pmid"], title=rec.get("title", ""),
                          detail=f"{rec.get('journal', '')} {rec.get('year', '')}".strip(),
                          retracted=bool(rec.get("retracted")))
            if rec.get("nct_id"):
                self._add("nct", rec["nct_id"], title=rec.get("title", ""),
                          detail=rec.get("status", ""))
            if rec.get("chembl_id"):
                self._add("chembl", rec["chembl_id"], title=rec.get("name", ""))
            if rec.get("clinvar_accession"):
                self._add("clinvar", rec["clinvar_accession"], title=rec.get("title", ""),
                          detail=rec.get("classification", ""))
            if rec.get("label_set_id"):
                name = ", ".join(rec.get("generic_name") or rec.get("brand_name") or [])
                self.other.append(f"FDA label: {name} (effective {rec.get('effective_date', '?')}) "
                                  f"{rec.get('dailymed_url', '')}".strip())
            if rec.get("gnomad_variant_id"):
                self.other.append(f"gnomAD {rec.get('dataset', '')}: {rec['gnomad_variant_id']}")


@dataclass
class Verification:
    cited: list[Source]
    unverified: list[str]
    retracted: list[Source]
    uncited_claims_possible: bool

    @property
    def ok(self) -> bool:
        return not self.unverified and not self.retracted


def find_citations(text: str) -> list[tuple[str, str]]:
    seen, out = set(), []
    for kind, pattern in PATTERNS.items():
        for match in pattern.finditer(text):
            ident = match.group(1) if kind == "pmid" else match.group(1).upper()
            if (kind, ident) not in seen:
                seen.add((kind, ident))
                out.append((kind, ident))
    return out


def verify(answer: str, ledger: Ledger) -> Verification:
    cited, unverified = [], []
    for kind, ident in find_citations(answer):
        source = ledger.sources.get((kind, ident))
        if source:
            cited.append(source)
        else:
            unverified.append(LABELS[kind].format(ident))
    return Verification(
        cited=cited,
        unverified=unverified,
        retracted=[s for s in cited if s.retracted],
        uncited_claims_possible=not cited and not ledger.other,
    )


def sources_section(check: Verification, ledger: Ledger) -> str:
    lines = ["## Sources retrieved and cited", ""]
    if not check.cited and not ledger.other:
        lines.append("_No database records were cited in this answer._")
    for src in check.cited:
        flag = " **RETRACTED**" if src.retracted else ""
        tail = f" ({src.detail})" if src.detail else ""
        lines.append(f"- [{src.label}]({src.url}): {src.title}{tail}{flag}")
    for item in ledger.other:
        lines.append(f"- {item}")
    if check.unverified:
        lines += ["", "## ⚠ Unverified citations", "",
                  "These identifiers appear in the answer but were **not** returned by any "
                  "database lookup in this run. Treat the statements that rely on them as "
                  "unsupported until checked by hand:", ""]
        lines += [f"- {label}" for label in check.unverified]
    if check.retracted:
        lines += ["", "## ⚠ Retracted papers cited", ""]
        lines += [f"- {s.label}: {s.title}" for s in check.retracted]
    return "\n".join(lines)
