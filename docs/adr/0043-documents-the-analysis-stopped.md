# 0043. Documents the analysis stopped ask for action

- Status: Accepted (an invalid XML e-invoice is a reason of its own, by [0069](0069-e-invoices-are-read-from-their-xml.md))
- Date: 2026-11-22

## Context

ADR 0039 decided that a document which is no invoice or holds several documents gets no invoice and asks for a person's action in the inbox, saying why. The inbox already has a view for documents that need action (ADR 0031), fed by one state, `NEEDS_ATTENTION`, which so far means one thing: the document is in doubt as an exact copy of another. That doubt clears when a person keeps the copy or its original is deleted for good. A document stopped by the analysis clears in another way, and a document can be both a copy in doubt and stopped.

## Decision

- **A reason of its own, apart from the state.** The document carries why the analysis stopped it: `NOT_AN_INVOICE` or `SEVERAL_DOCUMENTS`, or nothing. The state keeps saying whether it is in doubt as a copy; the product owner decided not to reuse it.
- **The analysis writes it, the document module owns it.** The run that is done records the gate's result through the document module's public API, in the transaction that ends the run: a reason when the gate stopped the document, none when it let it through, so a later run clears what an earlier one said. Saving a document never writes it, so a decision about the document at the same moment cannot write back an older reason.
- **The transaction that ends a run holds the document before the run,** as a discard does, so the two wait for each other instead of each holding what the other needs.
- **The view "Aktion nötig"** shows documents outside the trash that are in doubt as a copy or carry a reason; its count is the same. The document as the API gives it carries the reason, so the inbox can say why (#348).
- **No audit entry of its own:** `document.analysed` already records the gate's result (ADR 0042).
- What a person does about it follows with #343: letting the document through as an invoice; until then a stopped document has no way on but the trash.

## Consequences

- Each further reason a document needs action is a value of this reason, not a new state, as long as it is the analysis that decides it.
- A document in the trash keeps its reason and asks for action again once it is restored. Its analysis was done, so restoring starts no new run (ADR 0039); only a run that is done changes the reason, and a run that fails leaves it as it was.
