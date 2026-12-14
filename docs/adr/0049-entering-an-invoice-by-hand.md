# 0049. An invoice the analysis cannot read is entered by hand

- Status: Accepted (also for an invalid XML e-invoice, by [0069](0069-e-invoices-are-read-from-their-xml.md))
- Date: 2026-11-25

## Context

Some documents get no invoice from the analysis and never will: a file it cannot read (ADR 0040), a run that failed, or a file of several documents, which one invoice cannot stand for. The product owner decided on 2026-11-24 (#348, design canvas version 126, "Gestoppter Beleg") that a person enters the invoice by hand then; a file of several documents too, if it holds only one invoice after all, as the analysis cannot read such a file.

## Decision

- **Who and when:** a member who may edit documents, for a document whose last run failed, cannot be analysed, or stopped it as several documents; not while a run is queued or under way, not for a document in the trash or in doubt as a copy, and not for one that has an invoice.
- **What:** the values the edit form offers (ADR 0045), each group's fields, at least the invoice number, the invoice date and the sender's name. The kind is an invoice; choosing another kind of invoice comes with the amounts (#351).
- **Judged as a correction is:** the values are corrections of an empty reading. The analysis judges them by the same rules, normalisation and assessment, with the organization's thresholds and the day the document arrived; each counts as certain and has no place on the document (ADR 0045). A document without a judged run is always judged from an empty reading, so its invoice can be changed afterwards as any other.
- **Not the same invoice again:** an entered invoice is compared with the organization's others as a read one is (ADR 0047); the same sender, number and date is refused (422), and the form says so to correct what was typed.
- **Kept as a person's changes:** each value is a row of the invoice's history, with who entered it and marked as entered (`entered_by_hand`), so the invoice says "Von Hand erfasst von …" and not that a value was changed without a reason; a later change of it is a change again; a later run of the document, after a retry, applies them over its own reading, so what a person entered wins.
- **Recorded:** the audit entry `invoice.created` names the person and says the invoice was entered by hand, with the invoice's hash and no values (ADR 0042). The document no longer asks for action, and the analysis result says it has its invoice.

## Consequences

- An invoice entered by hand has no marks on its document: no value was found there.
- Amounts, payment and tax notes come with call B (#351); until then an invoice entered by hand has the same fields as one the analysis read.
