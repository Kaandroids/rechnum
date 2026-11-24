# 0048. A person can take a stopped document as an invoice

- Status: Accepted
- Date: 2026-11-24

## Context

The analysis stops a document that it reads as no invoice (ADR 0043) or as an invoice the organization has already (ADR 0047). It can be wrong: a delivery note that is in fact the invoice, or an invoice of its own with the number of another, such as a correction. Until now such a document had no way on but the trash. The product owner agreed the prototype on 2026-11-24 (#348, design canvas version 126, "Gestoppter Beleg").

## Decision

- **Who and how:** a member who may edit documents takes the document as an invoice in its window ("Als Rechnung übernehmen"), after a question that says what the analysis took it for. No reason is asked for.
- **Which documents:** those stopped as no invoice or as a repeat. Not a file of several documents: one invoice cannot stand for them; it is entered by hand instead (#348, next).
- **The decision is kept:** a row in `analysis_takeovers` with who and when, going with the document. The gate and the repeat step read it in every run, so it holds when the document is analysed again; both are worked again in each run, not taken over from an earlier one.
- **The analysis goes on:** a new run takes over the earlier run's other steps and is worked from the gate on; the document no longer asks for action meanwhile. The run creates the invoice as any run does, and its audit entry `document.analysed` says the decision let it through.
- **Recorded:** the audit entry `document.taken_as_invoice` names the person, what the analysis had stopped it as, and the new run (ADR 0016). It counts as starting the analysis again, with the same limits.

## Consequences

- A decision cannot be taken back: the invoice it led to is corrected, checked or its document discarded like any other.
- A document taken as an invoice is no longer compared with the organization's other invoices: the person said it is one of its own.
