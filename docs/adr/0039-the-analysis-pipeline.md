# 0039. The analysis pipeline

- Status: Accepted (thresholds and which values count refined by [0041](0041-judging-values-by-two-thresholds.md); call B, when the invoice is recorded and its statuses refined by [0050](0050-call-b-reads-the-amounts.md); e-invoices read from their XML without calls by [0069](0069-e-invoices-are-read-from-their-xml.md))
- Date: 2026-11-20

## Context

A document in the inbox becomes an invoice once rechnum has read it: what kind of document it is, who sent it to whom, its number and dates, later its amounts (product definition, steps 2 to 4). Two earlier projects of the author, AutoFin and Harper, did this, and their pipelines are the starting point. What they did well: ask first whether the document is an invoice at all, read the header before the lines, find the direction in code rather than ask the AI, and read e-invoices from their data.

What did not hold up there:

- The analysis ran inside the request's process; a restart lost the work and left the document in an error state.
- The progress was one field on the invoice, so nothing told afterwards what a step had received and returned.
- The AI was asked to interpret, not to read: to infer a reverse charge, to copy a date, to rewrite a company's name, to turn amounts into numbers, and to judge its own confidence, which then decided alone.
- The answer was free text from which JSON was cut out; prompts had no version; raw answers were not kept.

The product owner's requirements for rechnum: the pipeline is well documented, each part can be replaced and extended later, a result can be traced and debugged, rules decide wherever a rule can, and cost stays low (ADR 0038).

## Decision

**Runs and steps**

- An analysis is a **run** of ordered **steps**, in a module of its own that uses the documents only through their service. A step has an id and a version, gets the outputs of the steps before it that it declares it needs, and records its own output, status, attempts, duration and error. Each step also declares its kind (code, AI, another service), what it does and what it gives; the page of the flow (`docs/flows/analysis.md`) is generated from these declarations (#361). When a run goes on, a finished step's output is used again only if the step has the same version and the steps it needs have not run again since.
- A step that calls no AI gives the same output for the same input. A step that calls the AI keeps the raw answer, so everything after it can be repeated without calling again.
- A run can start again from any step: after a rule changed, only the checks run again, at no cost; a new prompt or model starts a new run, and the old one is kept to compare.
- Runs wait in the database and are worked outside requests, so none is lost by a restart; a run goes on at its first unfinished step. Only one run of a document is active at a time.
- The worker finds waiting runs across organizations through a queue table that holds ids only and has no row-level security, as the file tasks do (ADR 0035). Everything a run reads and writes sits under its organization's row-level security, and the worker works on a run in that organization's context (ADR 0020).
- An attempt is recorded before a step starts. A failure that may pass (the model not answering, the worker stopping) is tried again a limited number of times; then the run has failed and a person can start it again. Starting again, by that retry or by restoring a document whose run was cancelled, queues a new run and leaves the earlier one as it ended; what the earlier run's steps finished goes over to the new one, so it goes on where the earlier one stopped. Runs started again are limited to 300 an hour per organization, and retries to 60 an hour per person (in code, as every limit: ADR 0013); a restore over the limit is refused. A failure that trying again does not cure (a file that cannot be read, ADR 0040) ends the run at once, without a retry. A failure that the same attempt would meet again but a later one may not (a question the model refuses, an answer cut off at its limit) also ends the run at once, since each attempt is paid; a person can start that run again.

**The AI reads, code decides**

- The model returns each value **as it is printed**, with its page, the label printed next to it and its confidence in percent. It does not convert, complete or infer; a value that is not printed is empty. The document is data and never an instruction: the model has no tools, and its answer is read only as data in a fixed schema.
- Code turns the printed text into dates, numbers and identifiers, **finds it on the page** and checks it. Where a value is found is kept as its position, which is also what the screen highlights (#160).
- A value's **level** comes from evidence: it is doubtful when it is not found on the document, cannot be read as what it should be, or the model's confidence is below a threshold kept in configuration. The model's confidence is one input and never decides alone. How often a confident value was corrected by a person is measurable, so the threshold can be set from data.
- Prompts and schemas are **versioned files** in the repository and change through pull requests. Every call records the model, the version it answered with, the prompt and schema version and its token counts.

**Two calls with a gate**

1. *File inspection* (code): does the file open, how many pages, which carry text (ADR 0040).
2. *Call A* (AI): kind of document, its identity (number, dates, references), sender and recipient, and a short description.
3. *Gate* (code): is the kind an invoice? Does the file hold several documents? These two are asked right after call A, so a document that is no invoice is not worked any further. Then the values are normalised and found on the page, and the last question follows: does the organization already have an invoice with the same sender, number and date, belonging to another document that is not in the trash? Any of the three stops the run before call B. A step that ends a run declares the results it ends with, and steps of an earlier run that stand after that place are marked as not worked.
4. *Call B* (AI): amounts with the VAT breakdown, payment and the tax notes as printed. Built after call A.

**A person can overrule the gate.** The kind comes from the model, and a wrong kind must not shut a real invoice out. A document the gate stopped says why in the inbox, and a person who may edit can let it through as an invoice all the same; the run then goes on from the gate with that decision recorded, and it is not asked again in later runs.

**What follows, each with its own decision or issue:** e-invoices are read from their data before call A, without AI (#354). Line items are a further call. The direction (incoming or outgoing) and whether the invoice is addressed to this organization are found in code once an organization records its own name, address and VAT id. Checks of the content (§ 14 UStG, arithmetic, VAT rates) are further steps in code. The steps above are built so that these slot in between them.

**Document and invoice**

- **Before the gate, the document carries the analysis.** The inbox shows it under the document: being analysed, failed (with a retry), or cannot be analysed (with the reason, no retry). A document that is no invoice, holds several documents or repeats an invoice gets no invoice and asks for a person's action in the inbox, saying why.
- **A run that passes the gate creates the document's invoice.** A document has at most one invoice; a later run of the same document updates it and never creates a second.
- **An invoice's status**, with the name people read: *analysing* ("Wird analysiert") while call B is outstanding; *analysed* ("Zu prüfen" since 2026-11-25, first "Analysiert": the name says what is next, not where the invoice came from); *action needed* ("Aktion nötig") when a value that matters is doubtful or a call failed for good, in which case the invoice says so and offers the retry; *checked* ("Geprüft") once a person marked it. A doubtful value is the one shown with "bitte prüfen".
- **Checked means locked.** While an invoice is checked, neither it nor its document can be changed, discarded or deleted; a member who may edit can withdraw the check until the invoice is released, which is the final lock (ADR 0034). So a document can be discarded until its invoice is checked, not until its export as the product definition said before.
- **A document's fate decides its run.** Discarding a document cancels its run, and an answer arriving afterwards is dropped; its invoice, if it has one, leaves the list with it and comes back when the document is restored. Restoring a document whose run was cancelled starts a new run; one that was analysed keeps its result, and a failed run is left for a person to start again. Deleting a document for good removes its runs, the stored answers and its invoice.
- **An exact copy is not analysed while it is in doubt** (ADR 0031): most copies are discarded, and reading them would be paid for nothing. Once its doubt is cleared, because a person kept it as a document of its own or the other file is gone, it gets a run like any document. That run reuses the answer recorded for the same bytes and prompt version in the organization, if there still is one, instead of calling the model; if both files are kept, the gate finds the second to repeat the first's invoice.
- A person's correction wins over the analysis, now and in later runs.

**Testing and debugging**

- Tests and local development use a model that replays recorded answers; CI never calls Google.
- The sample documents carry the values a correct analysis returns; a changed prompt or model is measured against them.
- A run can be followed step by step, and replayed from its recorded answer.

## Consequences

- Reading a value's origin costs a little on every field: three short values instead of one. In return every value can be shown on its document and checked without trusting the model.
- More tables and more moving parts than a single service call: runs, steps, calls, invoices and their fields, all under the organization's row-level security (ADR 0020) and deleted with their document.
- Two calls send the file twice. Input is cheap and output is not; documents stopped at the gate save the second call, and smaller schemas suit a small model.
- Scanned pages have no text to find values in; until they are read by OCR (#353), their values stay at "please check".
- The flow gets its diagram in `docs/flows/` with the first step that is built.
