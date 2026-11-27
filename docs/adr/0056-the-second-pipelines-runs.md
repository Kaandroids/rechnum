# 0056. The second pipeline's runs

- Status: Accepted
- Date: 2026-11-27

## Context

The account assignment (ADR 0053) is the second pipeline: it runs on an invoice the first pipeline recorded, again when a person changes its positions, and its steps are recorded, versioned and replaceable like the first pipeline's (ADR 0039). The first pipeline's runs, steps and queue, and the worker that holds a run while a step waits for a model, already do all of that for a document. The product owner chose on 2026-11-27 to keep both pipelines in the same tables rather than in tables of their own.

## Decision

- **One set of tables, a pipeline per run.** `analysis_runs` gets a `pipeline`, `DOCUMENT` or `ACCOUNTS`. A document has at most one invoice, so an assignment's run stays the document's: it goes with the document's deletion and is cancelled by its trash like a reading. One run per document and pipeline is active at a time.
- **One worker.** It takes runs of both pipelines from the one queue and works the steps of the run's pipeline; what a run leaves behind at its end is the pipeline's. Holding, attempts, failures and recorded model calls are the same for both.
- **Everything that asks for a document's run asks for its reading's,** by `pipeline = 'DOCUMENT'`: the inbox, a retry, taking a document as an invoice, entering one by hand.
- **The invoice module says when an invoice was judged; the analysis decides whether to assign.** The invoice module publishes `InvoiceJudged` in the transaction that records an invoice or judges it again with a person's corrections, saying whether its positions may have changed. In the same transaction the analysis queues an assignment if the organization chose a chart, the invoice is not checked and its reading has no doubt (`ANALYSED`), and it has none yet or its positions changed. A run under way for positions that changed is cancelled: its answers would be for positions that no longer stand.
- **The first step takes the invoice as it stands** (`take`): its positions by their place, its counterparty and tax case, the chart in use and the lines of business. The later steps work on what it took, and their result is applied only to positions that still stand so (ADR 0053).
- **The invoice says where its assignment stands,** from its last run that was not cancelled, or why it has none: no chart, waiting for a person to clear the reading's doubts, under way, done, failed, or not run, as for an invoice checked before a chart was chosen. The analysis implements this for the invoice module, as it judges an invoice for it (ADR 0045).

## Consequences

- Following a run, a retry later, and recording every model call work for the assignment as they do for the reading, without a second copy of the worker.
- Each query of the runs has to name its pipeline; one that does not would take an assignment for a document's reading.
- Choosing a chart does not assign the invoices recorded before it; each is assigned when it is next judged.
