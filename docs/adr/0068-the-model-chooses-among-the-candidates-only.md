# 0068. The model chooses each position's account among its candidates only

- Status: Accepted
- Date: 2026-12-06

## Context

The step "choose" of the account assignment (ADR 0053, step 5) asks the model for each position's account among its candidates. Its prompt said so, but its schema allowed any text: an account outside the candidates was kept as the model gave it and marked with the doubt `OUTSIDE_CANDIDATES`, and one the organization does not use with `NOT_IN_CHART`. With the recorded sample answers of prompt v2, 24 of 88 positions got an account none of their candidates. ADR 0053 had settled against AutoFin's silent fallbacks; the product owner decided on 2026-12-01 that the model may not answer outside the candidates at all (#555).

## Decision

- **The schema holds the model to the candidates.** Each call's schema is made from the prompt's frame (`schema-v3.json`): an entry for each position under its id, whose account is one of that position's candidates or `null`. The prompt says the same; the schema makes sure. An answer that names another account anyway is unusable, as one that leaves out a position is.
- **None fitting stays none.** A position the model gives no account needs a person, as before (`NO_ACCOUNT`); there is no fallback to the nearest candidate.
- **The doubts `OUTSIDE_CANDIDATES` and `NOT_IN_CHART` go.** The candidates are accounts of the chart in use the organization uses, so neither can happen any more. A person still chooses any account of the chart.
- Prompt and schema v3, the sample documents' answers recorded again.

## Consequences

- The proposed account is only as good as the search. With the stand-in vectors of the tests and local runs, the right account is sometimes not among the candidates: with v3 the samples got no account outside them, 2 of 88 no account (before 4), and where the right one was missing the model chose the nearest fitting candidate with a confidence of 40 to 50 (such as 4654 instead of 4650 for drinks on a restaurant bill), which the organization's minimum marks as `LOW_CONFIDENCE`. How often that happens with the real vectors is to be measured once the search runs with them.
- An invoice whose stored doubts still name `OUTSIDE_CANDIDATES` or `NOT_IN_CHART` reads them as codes placed in no class, which stop it until its accounts are assigned again (ADR 0063). Only local data has them: rechnum is not deployed yet.
