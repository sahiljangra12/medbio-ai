import pytest

from medbio.http import HttpError
from medbio.tools.chembl import get_drug_mechanism
from medbio.tools.clinicaltrials import get_trial, search_trials
from medbio.tools.openfda import get_drug_label
from medbio.tools.pubmed import parse_pubmed_xml, search_pubmed
from medbio.tools.variants import get_gnomad_frequency, search_clinvar

PUBMED_XML = """<?xml version="1.0"?>
<PubmedArticleSet>
 <PubmedArticle>
  <MedlineCitation>
   <PMID>11111111</PMID>
   <Article>
    <Journal><ISOAbbreviation>N Engl J Med</ISOAbbreviation>
     <JournalIssue><PubDate><Year>2024</Year></PubDate></JournalIssue></Journal>
    <ArticleTitle>Drug X in <i>kidney</i> disease</ArticleTitle>
    <Abstract>
     <AbstractText Label="BACKGROUND">Background text.</AbstractText>
     <AbstractText Label="RESULTS">Hazard ratio 0.76.</AbstractText>
    </Abstract>
    <AuthorList>
     <Author><LastName>Rao</LastName><Initials>A</Initials></Author>
     <Author><CollectiveName>FLOW Trial Committees</CollectiveName></Author>
    </AuthorList>
    <PublicationTypeList><PublicationType>Randomized Controlled Trial</PublicationType></PublicationTypeList>
   </Article>
  </MedlineCitation>
  <PubmedData><ArticleIdList><ArticleId IdType="doi">10.1/abc</ArticleId></ArticleIdList></PubmedData>
 </PubmedArticle>
 <PubmedArticle>
  <MedlineCitation>
   <PMID>22222222</PMID>
   <Article>
    <Journal><Title>Some Journal</Title>
     <JournalIssue><PubDate><MedlineDate>2019 Jan-Feb</MedlineDate></PubDate></JournalIssue></Journal>
    <ArticleTitle>A withdrawn study</ArticleTitle>
    <PublicationTypeList><PublicationType>Retracted Publication</PublicationType></PublicationTypeList>
   </Article>
  </MedlineCitation>
 </PubmedArticle>
</PubmedArticleSet>"""


def test_parse_pubmed_xml_reads_structure_and_flags_retraction():
    first, second = parse_pubmed_xml(PUBMED_XML)
    assert first["pmid"] == "11111111"
    assert first["title"] == "Drug X in kidney disease"  # inline markup flattened
    assert first["abstract"] == "BACKGROUND: Background text.\nRESULTS: Hazard ratio 0.76."
    assert first["authors"] == ["Rao A", "FLOW Trial Committees"]
    assert (first["year"], first["doi"], first["retracted"]) == ("2024", "10.1/abc", False)
    assert second["year"] == "2019" and second["retracted"] is True and second["abstract"] == ""


def test_search_pubmed_keeps_search_order_and_reports_total(fake_http):
    http = fake_http({
        "esearch.fcgi": {"esearchresult": {"count": "57", "idlist": ["22222222", "11111111"],
                                           "querytranslation": "drug x[tiab]"}},
        "efetch.fcgi": PUBMED_XML,
    })
    out = search_pubmed("drug x", max_results=500, http=http)
    assert out["total_matches"] == 57
    assert [r["pmid"] for r in out["records"]] == ["22222222", "11111111"]
    assert http.calls[0][1]["retmax"] == 25  # capped


def test_search_pubmed_with_no_hits_skips_fetch(fake_http):
    http = fake_http({"esearch.fcgi": {"esearchresult": {"count": "0", "idlist": []}}})
    out = search_pubmed("zzzz", http=http)
    assert out["records"] == [] and len(http.calls) == 1


STUDY = {
    "hasResults": True,
    "protocolSection": {
        "identificationModule": {"nctId": "NCT03819153", "briefTitle": "FLOW"},
        "statusModule": {"overallStatus": "COMPLETED", "startDateStruct": {"date": "2019-06"}},
        "designModule": {"phases": ["PHASE3"], "studyType": "INTERVENTIONAL",
                         "enrollmentInfo": {"count": 3533},
                         "designInfo": {"allocation": "RANDOMIZED",
                                        "maskingInfo": {"masking": "QUADRUPLE"}}},
        "conditionsModule": {"conditions": ["Chronic Kidney Disease"]},
        "armsInterventionsModule": {"interventions": [{"name": "Semaglutide"}, {"name": "Placebo"}]},
        "outcomesModule": {"primaryOutcomes": [{"measure": "Kidney failure composite"}]},
        "sponsorCollaboratorsModule": {"leadSponsor": {"name": "Novo Nordisk A/S"}},
        "eligibilityModule": {"eligibilityCriteria": "Inclusion: T2D and CKD"},
    },
}


def test_search_trials_builds_query_and_summarises(fake_http):
    http = fake_http({"/studies": {"totalCount": 1, "studies": [STUDY]}})
    out = search_trials(condition="CKD", intervention="semaglutide", status=["completed"], http=http)
    params = http.calls[0][1]
    assert params["query.cond"] == "CKD" and params["filter.overallStatus"] == "COMPLETED"
    rec = out["records"][0]
    assert rec["nct_id"] == "NCT03819153" and rec["enrollment"] == 3533
    assert rec["interventions"] == ["Semaglutide", "Placebo"] and rec["has_posted_results"]
    assert "eligibility_criteria" not in rec  # only in the full record


def test_search_trials_rejects_empty_and_bad_status(fake_http):
    with pytest.raises(ValueError):
        search_trials(http=fake_http({}))
    with pytest.raises(ValueError):
        search_trials(condition="x", status=["FINISHED"], http=fake_http({}))


def test_get_trial_validates_id_and_returns_full_record(fake_http):
    with pytest.raises(ValueError):
        get_trial("NCT123", http=fake_http({}))
    rec = get_trial(" nct03819153 ", http=fake_http({"/studies/NCT03819153": STUDY}))["records"][0]
    assert rec["masking"] == "QUADRUPLE" and rec["eligibility_criteria"].startswith("Inclusion")


def test_drug_label_returns_requested_sections_and_truncates(fake_http):
    label = {"results": [{
        "set_id": "abc-123", "effective_time": "20250101",
        "openfda": {"generic_name": ["WARFARIN SODIUM"], "brand_name": ["Coumadin"]},
        "boxed_warning": ["WARNING: BLEEDING RISK"],
        "drug_interactions": ["x" * 5000],
    }]}
    rec = get_drug_label("warfarin", ["boxed_warning", "drug_interactions", "pregnancy"],
                         http=fake_http({"api.fda.gov": label}))["records"][0]
    assert rec["sections"]["boxed_warning"] == "WARNING: BLEEDING RISK"
    assert rec["sections"]["drug_interactions"].endswith("[truncated]")
    assert "pregnancy" not in rec["sections"]  # absent from the label, so not invented
    assert rec["dailymed_url"].endswith("setid=abc-123")


def test_drug_label_not_found_is_an_empty_result_not_an_error(fake_http):
    http = fake_http({"api.fda.gov": HttpError("u", 404, "NOT_FOUND")})
    out = get_drug_label("notadrug", http=http)
    assert out["records"] == [] and "no FDA label" in out["note"]


def test_drug_label_other_errors_propagate_and_bad_input_is_rejected(fake_http):
    with pytest.raises(HttpError):
        get_drug_label("warfarin", http=fake_http({"api.fda.gov": HttpError("u", 500, "boom")}))
    with pytest.raises(ValueError):
        get_drug_label('x" OR "y', http=fake_http({}))
    with pytest.raises(ValueError):
        get_drug_label("warfarin", ["dose_for_me"], http=fake_http({}))


def test_drug_mechanism_prefers_exact_name(fake_http):
    http = fake_http({
        "molecule/search": {"molecules": [
            {"molecule_chembl_id": "CHEMBL9", "pref_name": "SEMAGLUTIDE ACETATE"},
            {"molecule_chembl_id": "CHEMBL2108724", "pref_name": "SEMAGLUTIDE", "max_phase": "4.0",
             "first_approval": 2017, "black_box_warning": 1}]},
        "mechanism.json": {"mechanisms": [{"mechanism_of_action": "GLP-1 receptor agonist",
                                           "action_type": "AGONIST",
                                           "target_chembl_id": "CHEMBL1784"}]},
    })
    rec = get_drug_mechanism("Semaglutide", http=http)["records"][0]
    assert rec["chembl_id"] == "CHEMBL2108724" and rec["black_box_warning"] is True
    assert rec["mechanisms"][0]["target_chembl_id"] == "CHEMBL1784"
    assert get_drug_mechanism("zz", http=fake_http({"molecule/search": {"molecules": []}}))["records"] == []


def test_clinvar_reports_classification_with_review_status(fake_http):
    http = fake_http({
        "esearch.fcgi": {"esearchresult": {"count": "1", "idlist": ["17662"]}},
        "esummary.fcgi": {"result": {"17662": {
            "accession": "VCV000017662", "title": "NM_007294.4(BRCA1):c.68_69del",
            "genes": [{"symbol": "BRCA1"}],
            "germline_classification": {"description": "Pathogenic",
                                        "review_status": "reviewed by expert panel",
                                        "trait_set": [{"trait_name": "Hereditary breast ovarian cancer"}]},
        }}},
    })
    rec = search_clinvar("rs80357914", http=http)["records"][0]
    assert rec["clinvar_accession"] == "VCV000017662"
    assert (rec["classification"], rec["review_status"]) == ("Pathogenic", "reviewed by expert panel")


def test_gnomad_combines_exome_and_genome_counts(fake_http):
    payload = {"data": {"variant": {
        "variant_id": "17-43124027-ACT-A", "rsids": ["rs80357914"],
        "exome": {"ac": 30, "an": 100000, "homozygote_count": 0},
        "genome": {"ac": 10, "an": 100000, "homozygote_count": 0},
        "transcript_consequences": [{"gene_symbol": "BRCA1", "major_consequence": "frameshift_variant",
                                     "hgvsc": "c.68_69del", "hgvsp": "p.Glu23fs", "is_canonical": True}],
    }}}
    http = fake_http({"gnomad": payload})
    rec = get_gnomad_frequency("chr17-43124027-act-a", http=http)["records"][0]
    assert rec["allele_count"] == 40 and rec["allele_number"] == 200000
    assert rec["allele_frequency"] == pytest.approx(2e-4)
    assert http.calls[0][1]["variables"]["variantId"] == "17-43124027-ACT-A"


def test_gnomad_absent_variant_is_explained_and_bad_id_rejected(fake_http):
    out = get_gnomad_frequency("1-100-A-T", http=fake_http(
        {"gnomad": {"data": {"variant": None}, "errors": [{"message": "Variant not found"}]}}))
    assert out["records"] == [] and "not that it is harmful" in out["note"]
    with pytest.raises(ValueError):
        get_gnomad_frequency("rs123", http=fake_http({}))


def test_clinvar_puts_the_exactly_named_variant_first(fake_http):
    def rec(acc, title, cls):
        return {"accession": acc, "title": title,
                "germline_classification": {"description": cls, "review_status": "r"}}
    http = fake_http({
        "esearch.fcgi": {"esearchresult": {"count": "2", "idlist": ["1", "2"]}},
        "esummary.fcgi": {"result": {
            "1": rec("VCV000054425", "NM_007294.4(BRCA1):c.1974G>C (p.Met658Ile)", "Conflicting"),
            "2": rec("VCV000017662", "NM_007294.4(BRCA1):c.68_69del (p.Glu23fs)", "Pathogenic")}},
    })
    out = search_clinvar("NM_007294.4(BRCA1):c.68_69del", http=http)
    assert [r["clinvar_accession"] for r in out["records"]] == ["VCV000017662", "VCV000054425"]
