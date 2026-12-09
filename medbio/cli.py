"""Command line: ``medbio ask "question"`` and ``medbio singlecell file.h5ad``."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path


def _ask(args: argparse.Namespace) -> int:
    from .agent import ResearchAgent

    agent = ResearchAgent(model=args.model, max_steps=args.max_steps,
                          on_event=lambda m: print(f"  · {m}", file=sys.stderr))
    answer = agent.ask(args.question)
    report = answer.to_markdown()
    if args.out:
        Path(args.out).write_text(report, encoding="utf-8")
        print(f"report written to {args.out}", file=sys.stderr)
    else:
        print(report)
    check = answer.verification
    if check is not None and not check.ok:
        print("warning: the citation check found problems; see the end of the report",
              file=sys.stderr)
        return 2
    return 0


def _singlecell(args: argparse.Namespace) -> int:
    import anndata as ad

    from .singlecell import run_pipeline

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    result = run_pipeline(ad.read_h5ad(args.h5ad), condition_key=args.condition_key,
                          donor_key=args.donor_key, reference=args.reference,
                          treated=args.treated)
    result.cluster_labels.to_csv(out / "cluster_labels.csv")
    result.adata.obs.to_csv(out / "cells.csv")
    print("cells after each filter:", result.qc)
    print(result.cluster_labels.to_string())
    if result.de is not None:
        result.de.to_csv(out / "differential_expression.csv", index=False)
        result.de_summary.to_csv(out / "differential_expression_summary.csv", index=False)
        print(result.de_summary.to_string(index=False))
    for note in result.notes:
        print("note:", note)
    print(f"tables written to {out}/")
    return 0


def main(argv: list[str] | None = None) -> int:
    from .agent import DEFAULT_MODEL

    parser = argparse.ArgumentParser(prog="medbio", description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    ask = sub.add_parser("ask", help="answer a research question with cited evidence")
    ask.add_argument("question")
    ask.add_argument("--model", default=DEFAULT_MODEL)
    ask.add_argument("--max-steps", type=int, default=14)
    ask.add_argument("--out", help="write the Markdown report to this file")
    ask.set_defaults(func=_ask)

    sc = sub.add_parser("singlecell", help="run the single-cell RNA-seq pipeline on an .h5ad of raw counts")
    sc.add_argument("h5ad")
    sc.add_argument("--condition-key")
    sc.add_argument("--donor-key")
    sc.add_argument("--reference", help="name of the control condition")
    sc.add_argument("--treated", help="name of the treated condition")
    sc.add_argument("--out", default="singlecell_results")
    sc.set_defaults(func=_singlecell)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
