# 0045. Correcting what the analysis read

- Status: Accepted
- Date: 2026-11-24

## Context

A person corrects a value the analysis read (#352): an invoice number misread, a postcode cut off. The product owner decided on the design canvas (version 114, board "Rechnung") how: a change may carry a reason, chosen from common ones or written in the person's own words, and the window then says who changed the group and why. The issue sets the rules: a changed value counts as certain, a person's change wins over any later run, only the checks that depend on the value run again and the model is not called.

ADR 0042 decided what such a change leaves behind: its old and new content stays where it goes with the document, and its audit entry keeps a hash only, since values are personal data and the audit log cannot be changed.

Two modules are involved. The invoice module holds the invoice and its values; the analysis module reads documents, turns printed text into data (`Normalisation`) and judges each value and the invoice's status (`Assessment`), and records invoices through the invoice module. A change must be judged by the same rules as a reading, or a corrected date would be checked differently from a read one.

## Decision

- **A change is kept as a correction of the reading.** The invoice module keeps each change in `invoice_value_changes`: the field, the text before and after, who made it and when, and its reason. A field's latest change is its correction. The table goes with the invoice, and so with the document (GDPR Art. 17). An empty text says the value is not on the document.
- **The analysis judges it, through an interface the invoice module defines.** The invoice module declares `InvoiceJudge`, which takes an invoice's corrections and gives the invoice as the analysis then judges it; the analysis module implements it. The dependency stays one way, from the analysis to the invoice module, and the rules stay in one place.
- **Judged by the same rules, without the model.** Each correction replaces call A's text of its field in the run's reading; the normalisation and the assessment run again on that, from the outputs the last run stored. A corrected value has the confidence 100 and no place on the document, so neither the model's doubt nor the search for its place applies; what the normalisation and the date checks find still does: a VAT id with a wrong check digit stays doubtful whoever typed it. The status follows (ADR 0041).
- **A person's change wins.** Each run that is done applies the document's corrections in the same way before it records the invoice, so a new analysis keeps them. The steps' own outputs stay the model's reading, which shows what the model read and what the person changed.
- **One audit entry for the change,** `invoice.values_changed`, with the person who made it: the fields changed, the reason's code, the invoice before and after as `invoice.created` records it (status, confidence, doubts, the values' hash), and for a reason in the person's own words its hash with the invoice's salt, never the text (ADR 0042).
- **The reasons:** `WRONGLY_READ` (Falsch erkannt), `INCOMPLETELY_READ` (Unvollständig erkannt), `CLARIFIED_WITH_SENDER` (Mit dem Rechnungssteller geklärt), `OWN_ENTRY_CORRECTED` (Eigene Eingabe korrigiert) and `OTHER`, which asks for the person's words, at most 200 characters. A reason is optional; an organization making it required comes with its settings (#386).
- **Who:** members who may edit documents (`EDIT_DOCUMENTS`). The values call A reads can be changed; what the gate decided by, the kind and whether the file holds several documents, cannot: letting a stopped document through is a decision of its own (#348).

## Consequences

- A new step or rule in the normalisation or the assessment applies to corrections as well, without more work.
- An invoice changed by a person shows the change: the API gives each field's latest change with its author and reason, and a value without a place is one a person typed.
- A change before an invoice is checked is open; once checks lock an invoice (#349), changing it is refused until the check is withdrawn.
- Whether the hash and the names of the changed fields may stay in the audit log after a document is deleted is part of the legal review (#104).
