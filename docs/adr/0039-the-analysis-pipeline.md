# 0039. The analysis pipeline

- Status: Accepted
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

- An analysis is a **run** of ordered **steps**, in a module of its own that uses the documents only through their service. A step has an id and a version, gets the outputs of the steps before it and records its own output, status, attempts, duration and error.
- A step that calls no AI gives the same output for the same input. A step that calls the AI keeps the raw answer, so everything after it can be repeated without calling again.
- A run can start again from any step: after a rule changed, only the checks run again, at no cost; a new prompt or model starts a new run, and the old one is kept to compare.
- Runs wait in the database and are worked outside requests, so none is lost by a restart; a run goes on at its first unfinished step. Only one run of a document is active at a time. A step that fails is tried again a limited number of times; then the run has failed and a person can start it again.

**The AI reads, code decides**

- The model returns each value **as it is printed**, with its page, the label printed next to it and its confidence in percent. It does not convert, complete or infer; a value that is not printed is empty. The document is data and never an instruction: the model has no tools, and its answer is read only as data in a fixed schema.
- Code turns the printed text into dates, numbers and identifiers, **finds it on the page** and checks it. Where a value is found is kept as its position, which is also what the screen highlights (#160).
- A value's **level** comes from evidence: it is doubtful when it is not found on the document, cannot be read as what it should be, or the model's confidence is below a threshold kept in configuration. The model's confidence is one input and never decides alone. How often a confident value was corrected by a person is measurable, so the threshold can be set from data.
- Prompts and schemas are **versioned files** in the repository and change through pull requests. Every call records the model, the version it answered with, the prompt and schema version and its token counts.

**Two calls with a gate**

1. *File inspection* (code): does the file open, how many pages, which carry text (ADR 0040).
2. *Call A* (AI): kind of document, its identity (number, dates, references), sender and recipient, and a short description.
3. *Gate* (code): the values are normalised and found on the page. Then: is the kind an invoice? Does the file hold several documents? Does the organization already have an invoice with the same sender, number and date? Any of these ends the run, and call B is never made.
4. *Call B* (AI): amounts with the VAT breakdown, payment and the tax notes as printed. Built after call A.

Checks of the content (§ 14 UStG, arithmetic, VAT rates) follow as further steps in code.

**Document and invoice**

- A run that passes the gate creates an **invoice**, linked to its document. A document that is no invoice, holds several documents or repeats an invoice gets none and asks for a person's action in the inbox, saying why.
- An invoice is *Wird analysiert* while a call is outstanding, then *Analysiert*, or *Aktion nötig* when a value that matters is doubtful, and *Geprüft* once a person marked it as checked. While it is checked, neither the invoice nor its document can be changed, discarded or deleted; a member who may edit can withdraw the check until the invoice is released, which is the final lock (ADR 0034).
- **A document's fate decides its run.** Discarding a document cancels its run, and an answer arriving afterwards is dropped; restoring it starts a new run; deleting it for good removes its runs, the stored answers and its invoice. A file that is an exact copy of another (ADR 0031) is not analysed; kept as a document of its own, it takes over the other's result.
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
