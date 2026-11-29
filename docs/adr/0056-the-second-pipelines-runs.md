# 0056. The second pipeline's runs

- Status: Accepted (waits only for stopping doubts since [0062](0062-only-certain-findings-stop-an-invoice.md))
- Date: 2026-11-27

## Context

The account assignment (ADR 0053) is the second pipeline: it runs on an invoice the first pipeline recorded, again when a person changes its positions, and its steps are recorded, versioned and replaceable like the first pipeline's (ADR 0039). The first pipeline's runs, steps and queue, and the worker that holds a run while a step waits for a model, already do all of that for a document. The product owner chose on 2026-11-27 to keep both pipelines in the same tables rather than in tables of their own.

## Decision

- **One set of tables, a pipeline per run.** `analysis_runs` gets a `pipeline`, `DOCUMENT` or `ACCOUNTS`. A document has at most one invoice, so an assignment's run stays the document's: it goes with the document's deletion and is cancelled by its trash like a reading. One run per document and pipeline is active at a time.
- **One worker.** It takes runs of both pipelines from the one queue and works the steps of the run's pipeline; what a run leaves behind at its end is the pipeline's. Holding, attempts, failures and recorded model calls are the same for both.
- **Everything that asks for a document's run asks for its reading's,** by `pipeline = 'DOCUMENT'`: the inbox, a retry, taking a document as an invoice, entering one by hand.
- **The invoice module says when an invoice changed; the analysis decides what that means for its accounts.** The invoice module publishes `InvoiceChanged` in the transaction that records an invoice, judges it again with a person's corrections, checks it or takes its check back. In the same transaction the analysis looks at the invoice as it now stands. An invoice that is checked, whose reading has a doubt, or whose organization chose no chart gets no run, and a run under way is stopped. Otherwise a run is queued unless the last one was for the same inputs: the invoice's positions, its counterparty and its tax case, which each run keeps as a hash. A run under way for other inputs is stopped: its answers would be for what no longer stands. So a change made while the reading had a doubt is taken once the doubt is cleared, and a corrected date starts nothing.
- **A restore that starts an assignment the trash cancelled counts as a run started again,** against the same limit per organization as a reading's (ADR 0040): trash and restore are no way around it. Corrections are limited per member; a cap on what an organization spends on the model is #356.
- **The first step takes the invoice as it stands** (`take`): its positions by their place, its counterparty and tax case, the chart in use and the lines of business. The later steps work on what it took, and their result is applied only to positions that still stand so (ADR 0053).
- **The invoice says where its assignment stands,** from its last run that was not cancelled, or why it has none: waiting for a person to clear the reading's doubts, under way, done, failed, or not run, as for an invoice checked before its assignment ran (a chart is always in use, ADR 0058). The analysis implements this for the invoice module, as it judges an invoice for it (ADR 0045).

## Consequences

- Following a run, a retry later, and recording every model call work for the assignment as they do for the reading, without a second copy of the worker.
- Each query of the runs has to name its pipeline; one that does not would take an assignment for a document's reading.
- Choosing a chart does not assign the invoices recorded before it; each is assigned when it next changes.
- A failed assignment is not started again by itself; a person chooses the positions' accounts in the invoice's window instead (#463). Starting it again from there is left for later.
