# 0046. Checking an invoice locks it and its document

- Status: Accepted (the accounts as a condition of checking added by [0053](0053-assigning-accounts.md))
- Date: 2026-11-24

## Context

A person checks what the analysis read and corrects it (ADR 0045). The product owner decided on 2026-11-20 what checking means (#349): a checked invoice is read-only, and its document can neither be put in the trash nor deleted, until a member takes the check back; the final lock comes later with the release (ADR 0034), after which an invoice is only corrected by a new entry (GoBD). Two modules are involved: the invoice belongs to the invoice module, the document and its trash to the document module, and the document module does not depend on the invoice module.

## Decision

- **The invoice carries the check:** who checked it and when, or nothing. Its status, analysed or action needed, stays the analysis's judgement; a checked invoice no longer needs action, so the view "action needed" leaves it out.
- **Members who may edit documents** check an invoice and take the check back (`POST` and `DELETE …/invoices/{id}/check`), with the audit entries `invoice.checked` and `invoice.check_withdrawn` (ADR 0016). No reason is asked for either.
- **A checked invoice is read-only:** a change of its values is refused (409) until the check is taken back.
- **Its document stays:** the invoice module publishes the view `invoice_standing` (the document of each invoice, and whether it is checked), as the document module publishes `document_standing` (ADR 0044). Discarding and deleting a document refuse (409) when the document's invoice is checked. A discard reads it after it wrote its row; a delete reads it before, as its document is in the trash and cannot be checked, and a restore and check meanwhile change the document's version, so the delete fails. Checking holds the document first (`Documents.hold`), so a discard at the same moment either waits and then sees the check, or is done before and the check finds the document in the trash (404).
- **The screens offer neither:** the document as listed (`invoiceChecked`) says whether its invoice is checked, so the document window leaves out "In den Papierkorb".
- A run of the analysis does not reach a checked invoice: a document whose run is done gets no new run while it stays out of the trash (ADR 0039), and a checked invoice's document cannot go there. Recording an invoice refuses a checked one all the same, so a run that reached it would fail visibly instead of writing over what a person checked.

## Consequences

- The release (a later milestone) builds on the check: only a checked invoice can be released, and a released one can no longer be taken back.
- Both modules keep their direction: the invoice module asks the document module to hold a document, and the document module reads the invoice module's view, never its code.
