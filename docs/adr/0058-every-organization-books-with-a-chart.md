# 0058. Every organization books with a chart of accounts

- Status: Accepted
- Date: 2026-11-27

## Context

ADR 0055 let an organization use no chart of accounts until it chose one, and ADR 0053 made the account assignment wait for that choice: an invoice then showed that no chart was chosen, needed no accounts and could be checked without them. Few organizations would choose before their first invoice, so the assignment, rechnum's second pipeline, would not run for most of them. rechnum has one standard an organization can use, SKR 03 (ADR 0057).

## Decision

- **Every organization books with a chart:** rechnum's SKR 03 until it chooses another standard or one of its copies (decided by the product owner on 2026-11-27). An organization that never chose one reads as using SKR 03; nothing is stored for it, so no step at sign-up and no migration is needed, and its first choice of another chart is its first change in the change log.
- **There is no state without a chart:** every recorded invoice whose reading has no doubt is assigned accounts as soon as it is recorded, and the invoice no longer says that no chart was chosen.
- **Changing the chart** leaves the invoices assigned before as they are; it counts for later analyses (ADR 0055).

## Consequences

- Every analysed invoice costs the account assignment's calls (ADR 0053) from the start.
- The settings and the charts page always name a chart in use.
- Invoices recorded before this decision without a chart keep no assignment until they change or are analysed again; rechnum held no organization's data then.
