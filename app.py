"""MedBio web app. Run with:  streamlit run app.py"""

import os

import streamlit as st

from medbio import safety
from medbio.agent import DEFAULT_MODEL, ResearchAgent

st.set_page_config(page_title="MedBio Research Assistant", page_icon="🧬", layout="centered")
st.title("MedBio Research Assistant")
st.caption("Cited answers from PubMed, ClinicalTrials.gov, FDA labels, ChEMBL, ClinVar and gnomAD.")

with st.sidebar:
    st.header("About")
    st.markdown(
        "Ask a research question about a disease, drug, trial, gene or variant. "
        "MedBio looks it up in public databases and writes a synthesis in which every "
        "citation is checked against the records it actually retrieved.")
    st.warning("For research and education only. Not medical advice, and not for "
               "decisions about an individual patient.")
    model = st.text_input("Model", DEFAULT_MODEL)
    max_steps = st.slider("Search budget (model turns)", 4, 24, 14)
    st.markdown("**Try**")
    examples = [
        "What is the randomized-trial evidence that GLP-1 receptor agonists slow chronic kidney disease?",
        "Is BRCA1 c.68_69del pathogenic, and how common is it?",
        "Which phase 3 trials of lecanemab are recruiting, and what does its label warn about?",
    ]
    for example in examples:
        if st.button(example, use_container_width=True):
            st.session_state["question"] = example

if not os.environ.get("ANTHROPIC_API_KEY"):
    st.error("Set the ANTHROPIC_API_KEY environment variable before starting the app "
             "(see README). The key is read from the environment and never typed here.")
    st.stop()

question = st.text_area("Your question", key="question", height=100)
if st.button("Research", type="primary") and question.strip():
    steps = st.status("Searching the databases…", expanded=True)
    agent = ResearchAgent(model=model, max_steps=max_steps, on_event=steps.write)
    try:
        answer = agent.ask(question)
    except Exception as exc:
        steps.update(label="Failed", state="error")
        st.error(f"{type(exc).__name__}: {exc}")
        st.stop()
    steps.update(label=f"Done: {len(answer.tool_calls)} database lookups", state="complete",
                 expanded=False)
    check = answer.verification
    if check is not None:
        if check.unverified:
            st.error(f"{len(check.unverified)} citation(s) could not be matched to a retrieved "
                     "record. They are listed at the end of the report.")
        elif check.cited:
            st.success(f"All {len(check.cited)} cited records were retrieved in this run.")
    report = answer.to_markdown()
    st.markdown(report)
    st.download_button("Download report (.md)", report, file_name="medbio_report.md")
else:
    st.markdown(safety.DISCLAIMER)
