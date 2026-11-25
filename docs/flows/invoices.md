# Invoices

An invoice is what a document became once the analysis read it as one (ADR 0039): it belongs to its document, holds each value as printed and as data with the evidence for it, and is analysed or needs action (ADR 0041). A run of the analysis creates one, or a person enters it by hand for a document the analysis cannot read (ADR 0049); a person can correct its values (ADR 0045) and check it (ADR 0046).

## Reading

| Step | Who | Endpoint |
|---|---|---|
| List a view of the invoices (all, action needed), newest first by their documents' arrival, paged | Every member (`VIEW_DOCUMENTS`) | `GET /api/organizations/current/invoices?view=…` |
| Search a view for the sender or the number; the term travels in the body (ADR 0036) | Same | `POST …/invoices/search` |
| Count the invoices of each view; with a search, how many match in each | Same | `GET …/invoices/counts`, `POST …/invoices/search/counts` |
| Read one invoice with every value, its evidence and each field's latest change by a person | Same | `GET …/invoices/{id}` |

An invoice whose document is in the trash is not read. The lists read the documents' arrival, trash and file name through the view the document module publishes (`document_standing`, ADR 0044).

## Correcting values

```mermaid
sequenceDiagram
    actor Person as Accountant, admin or owner
    participant Invoice as Invoice module
    participant Analysis as Analysis module
    participant DB as PostgreSQL
    Person->>Invoice: PATCH /api/organizations/current/invoices/{id}/values<br/>(new texts by field, a reason, the person's own words for OTHER)
    Invoice->>Invoice: permission EDIT_DOCUMENTS, else 403<br/>own words with OTHER only, else 400
    Invoice->>DB: lock the invoice, if its document is not in the trash (else 404)<br/>and it is not checked (else 409)
    Invoice->>DB: a row in invoice_value_changes per value that changes:<br/>field, text before and after, reason, author
    Invoice->>Analysis: judge the invoice with every correction (InvoiceJudge)
    Analysis->>DB: the outputs read, locate and assess of the document's last judged run
    Analysis->>Analysis: each correction replaces call A's text of its field,<br/>with confidence 100 and no place to look for,<br/>normalise and assess again, without the model<br/>(a field call A does not read, or the gate decided by: 400)
    Analysis-->>Invoice: the invoice as judged
    Invoice->>DB: status, judgement, values and their hash rewritten,<br/>audit entry invoice.values_changed (author, fields, reason,<br/>hash of the own words, invoice before and after, no values)
    Invoice-->>Person: 200 with the invoice as it now is
```

- A value given as it already stands is no change: with none, nothing is written and no audit entry is made.
- An empty text says the value is not on the document. A corrected value counts as certain; what the normalisation and the date checks find still applies, so a VAT id with a wrong check digit stays doubtful whoever typed it.
- A person's change wins: every later run of the document applies the corrections to its own reading before it records the invoice (see [Analysis](analysis.md)).
- The history goes with the invoice and so with its document (GDPR Art. 17); the audit entry keeps hashes only (ADR 0042). The reason is optional until an organization can require it (#386).

## Checking

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Open: the analysis records the invoice
    Open --> Checked: POST …/invoices/{id}/check<br/>audit entry invoice.checked
    Checked --> Open: DELETE …/invoices/{id}/check<br/>audit entry invoice.check_withdrawn
    Open --> [*]: its document is discarded and deleted
```

- Members who may edit documents (`EDIT_DOCUMENTS`) check an invoice and take the check back; neither asks for a reason. Checking twice, or taking back a check that is not there, answers 409.
- A checked invoice is read-only: a change of its values answers 409. Its document can neither be put in the trash nor deleted (409); the document as listed says so (`invoiceChecked`), and the screens offer neither.
- The document module reads the check through the view the invoice module publishes (`invoice_standing`). Checking holds the document first, as a discard does, so a discard at the same moment either waits and then sees the check, or comes first and the check finds the document in the trash (404).
- A checked invoice no longer counts as needing action; its status stays what the analysis judged.
- The release, a later milestone, builds on the check: only a checked invoice is released, and a released one is no longer taken back (ADR 0034).
