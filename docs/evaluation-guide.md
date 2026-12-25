# Evaluation

## Reproduce

From the project root in Git Bash

```bash
./.venv/Scripts/python.exe -m unittest discover -s tests -v
./.venv/Scripts/python.exe -m app.evaluate --runs 3 --output data/evaluation-local.json
```

The evaluator creates a temporary database and runs the fictional verification example. It compares unique extracted claims with the manually specified facts in `app/ml/data/verification_gold.json`. It also checks whether each extracted passage occurs in its stored source and matches a gold claim.

Precision is the fraction of extracted unique claims found in the gold set. Recall is the fraction of gold claims extracted. Status accuracy is measured on matched claims. Citation coverage checks references against the saved snapshot. These measurements describe this small fixture and do not establish accuracy on real market research.

The checked-in `docs/evaluation.json` contains one local run of the evaluator with three repetitions. Elapsed times depend on the computer and include model loading on the first run. Paid API calls are zero for the local workflow. Hardware, electricity and hosting costs are outside this count.

## Human review rubric

For a real report, choose a sample of material claims and inspect the original sources. Record the following for each claim in the dashboard review note or a separate review sheet.

| Measure | How to assess |
| --- | --- |
| Factual support | Supported, contradicted or insufficient evidence |
| Citation quality | Does the reference identify the relevant source passage? |
| Usefulness | Score 1 to 5 for relevance to the research question and decisions |
| Scope | Check the period, geography, units and population |

Record the reviewer, sample size and date. Summarize the counts and average usefulness only after a person completes the review. No human review scores have been collected for this project.

## Failure coverage

Automated tests cover missing inputs, conflicting claims, invalid review decisions, a simulated model failure, public-source timeouts and partial source failures. Public providers can change their responses. Live provider availability requires a separate internet-connected check.
