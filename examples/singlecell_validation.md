# Single-cell module: validation run

`medbio.singlecell.run_pipeline` on GEO GSE96583 batch 2 (Kang et al. 2018,
PMID 29227470): human blood cells from 8 donors, control vs interferon-β.
Input: 24,679 cells the authors' genotype-based method called singlets.
Run time: 120 s on 2 CPU cores.

- Cells after filtering: 24,562; genes kept: 15,701; 12 clusters.
- Automated cell-type labels agree with the authors' published labels for
  **92.6%** of cells.
- Clusters 4, 5 and 11 had weak marker scores and are flagged as tentative.

Differential expression, interferon-β vs control (DESeq2 on donor-level
pseudobulk, paired by donor; DE = adjusted p < 0.05 and |log2 fold change| > 1):

| Cell type | Cells | Donors per condition | Genes tested | DE genes | Up | Down |
|---|---|---|---|---|---|---|
| B cells | 2,653 | 8 | 8,914 | 533 | 392 | 141 |
| CD14+ Monocytes | 5,827 | 8 | 10,157 | 2,131 | 1,160 | 971 |
| CD4 T cells | 10,187 | 8 | 10,970 | 519 | 398 | 121 |
| CD8 T cells | 2,377 | 8 | 8,158 | 218 | 196 | 22 |
| Dendritic cells | 449 | 8 | 6,691 | 477 | 375 | 102 |
| FCGR3A+ Monocytes | 1,036 | 8 | 7,322 | 902 | 543 | 359 |
| Megakaryocytes | 276 | 4 | 2,902 | 50 | 48 | 2 |
| NK cells | 1,757 | 8 | 7,790 | 320 | 253 | 67 |

Sanity check: *ISG15*, a classic interferon-stimulated gene, has log2 fold
change 7.73 in CD14+ monocytes (adjusted p = 3.3e-59).

The megakaryocyte row rests on 4 donors and few cells; treat it as weak.
