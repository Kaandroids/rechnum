# 0037. Coverage thresholds of 90 %

- Status: Accepted
- Date: 2026-11-19

## Context

CI has reported test coverage since #78, without a threshold, so that a drop would show in review. A drop only shows if someone looks for it. When the product owner chose a threshold (2026-11-19), the codebase stood at these levels:

- backend lines 97.9 %, branches 92.2 %;
- frontend lines 96.7 %, branches 90.2 %, after #328 raised frontend branches from 88.8 %.

## Decision

- **CI fails below 90 %**: for lines, branches, methods (functions) and instructions (statements), in the backend and in the frontend alike. The thresholds are global, over the whole codebase, not per file.
- **Each tool enforces its own threshold:**
  - backend: JaCoCo's `check` goal in `backend/pom.xml`, so `./mvnw verify` fails locally as in CI;
  - frontend: `coverageThresholds` in `frontend/angular.json`, applied whenever tests run with coverage (`npm test -- --watch=false --coverage`, as CI runs them).
- **Every source file counts**, also one that no test loads: the frontend lists them with `coverageInclude`, as JaCoCo does with every compiled class. Left out, as before, are the generated API client, test helpers and the UI preview (`coverageExclude`). Nothing new is left out to meet a threshold.
- **Each run counts by itself:** the backend does not add data of earlier runs (`append` off), so a local run without `clean` judges as CI does.
- **The threshold is never lowered to make a change pass.** A change that drops below it brings the tests it lacks. Lowering a threshold is a decision of its own, recorded here.

## Consequences

- A pull request that adds code without tests fails CI, and with it `CI OK`. Frontend branches start only just above 90 %, so even a small untested change can fail them.
- Coverage says which code the tests run, not whether they check it: a test without an assertion also counts. What a test checks stays with review and the mutation checks done for each fix. Automated mutation testing (PIT, Stryker) may follow as its own decision.
- A global threshold lets a well-tested file carry a poorly tested one. Per-file thresholds were not chosen: they would fail on small files with one unreachable branch.
