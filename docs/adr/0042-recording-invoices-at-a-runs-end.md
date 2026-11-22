# 0042. Invoices as a module of their own, recorded at a run's end

- Status: Accepted
- Date: 2026-11-22

## Context

ADR 0039 decided that a run that passes the gate creates the document's invoice, that a document has at most one, and that a later run updates it. It left open where the invoice lives in the code, at which moment of a run it is written, and what the audit log keeps of it. A step works outside a transaction and may take as long as a model's answer; a document can go to the trash meanwhile, which cancels its run, and nothing of a cancelled run may be kept.

## Decision

- **Invoices are a module of their own**, `invoice`, next to `analysis`. The analysis creates invoices; checking, booking, release and export, which follow, work on invoices and have nothing to do with how one was read. The analysis records an invoice through the module's public API and knows nothing of its tables.
- **The invoice is written by the worker in the transaction that ends the run**, not by a step: with the run's end or not at all. A run that is no longer the worker's, because its document went to the trash or another worker took it, leaves no invoice.
- **What is kept:** the invoice with its status, the average confidence and the thresholds it was judged by (ADR 0041), and one row per value the analysis judged: the text as printed, the value as data, the model's confidence, why it is doubtful, and the page and box it was found in. The kind of document and whether the file holds several are values too, without a printed text. A later run replaces the rows. When the service was provided, which the normalisation's rules find and which is no printed value of its own, is kept with the invoice: a day or a period, and the rule that said so.
- **Audit entries, without a person** (ADR 0016): the analysis acted, so the entry has no actor.
  - `invoice.created`, or `invoice.analysed_again` when a later run updated it, with the invoice's status and each value with its confidence, so a person's later change can be held against what the analysis read.
  - `document.analysed` for every run that is done, with its result (an invoice, no invoice, several documents), the document's kind, and the model and prompt version that read it.
- A run that fails writes no audit entry: nothing of the organization's data changed. The run itself keeps why it failed.

## Consequences

- An audit entry of an invoice holds the invoice's values: the sender's and the recipient's names and addresses stay in the log as long as the log is kept, also after the document is deleted for good. That is what makes the log say what was read; it is the organization's own business record under row-level security, as the entry of an upload keeps the file's name.
- The run's end does more than set a status. If the invoice cannot be written, the run fails, with the reason at its last step, and a person can start it again; taken again by itself it would fail the same way each time.
- A separate kind of actor for the AI in the audit log is not introduced: an entry without a person whose action is `document.analysed` or `invoice.created` says so, and the model is named in the entry.
