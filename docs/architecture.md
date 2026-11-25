# Architecture

rechnum checks the invoices of its customers' organizations and keeps them as their archive (ADR 0016). Not deployed yet; the target is Google Cloud.

## Context

```mermaid
flowchart LR
    user["Customer users<br/>(members of organizations)"]
    rechnum["rechnum"]
    mail["Mail server (SMTP)<br/>Mailpit locally"]
    model["Gemini on Google Cloud<br/>EU endpoint<br/>recorded answers locally"]
    user -- "browser, HTTPS" --> rechnum
    rechnum -- "a document and a question,<br/>for its analysis" --> model
    rechnum -- "links (registration, reset, invitation)<br/>and notices" --> mail
    mail -- "email" --> user
```

## Containers

```mermaid
flowchart LR
    browser["Frontend<br/>Angular, in the browser"]
    subgraph gcp["Google Cloud (planned)"]
        api["Backend<br/>Spring Boot, Cloud Run"]
        db[("PostgreSQL<br/>data, audit log")]
        redis[("Redis<br/>rate limits, revoked sessions")]
        gcs[("Cloud Storage<br/>document originals,<br/>locked once released")]
        model["Gemini<br/>location eu, never global"]
    end
    mail["Mail server (SMTP)"]
    browser -- "/api, JSON (documents: multipart PDF upload,<br/>PDF download; audit log export: CSV)<br/>access token in the header,<br/>refresh token in a cookie" --> api
    api -- "JDBC as rechnum_app,<br/>row-level security per tenant" --> db
    api --> redis
    api -- "streams files, locks them at release,<br/>deletes them on a file task" --> gcs
    api --> mail
    api -- "a PDF, a prompt and a schema;<br/>as the backend's service account, no API key" --> model
```

- **Frontend:** a single-page app without server rendering. It calls the backend only through relative `/api` URLs (ADR 0005) with a client generated from the API spec (ADR 0002). It keeps the access token in memory only (ADR 0006). It draws the pages of documents with PDF.js into canvases, its worker and data served from the app, never a CDN (ADR 0031).
- **Backend:** one deployable unit made of modules (`identity`, `organization`, `audit`, `tenancy`, `ratelimit`, `mail`, `document`, `analysis`, `invoice`) that use each other only through their public API (ADR 0001).
- **Analysis:** each document taken in gets a run of ordered steps, queued in PostgreSQL in the transaction that commits the document and worked outside requests by a worker in the backend; a worker that stops lets go of its run, which goes on at its first unfinished step (ADR 0039). The first step opens the file with PDFBox, reading only: page count, pages with text. An encrypted or broken file, one of more than 50 pages, one made to exhaust the reader (over 64 MB unpacked without its pictures, two million drawing instructions or a minute to find its text; no document made to be read comes near these) or one that stops the worker on every attempt cannot be analysed: its run fails for good and is not tried again (ADR 0040). The step that finds the values on their pages reads every character under the same limits, so such a file can be refused there too. Putting a document in the trash cancels its run, restoring it queues a new one, and a person can start a failed run again (`POST …/documents/{id}/analysis/retry`, with an audit entry). Runs started again, by a retry, by restoring a document whose run was cancelled or by taking a stopped document as an invoice, are limited per organization. A run that passes the gate and the repeat check ends by creating the document's invoice, or updating the one it has, in the transaction that ends the run; each value is kept as printed and as data, with the model's confidence, why it is doubtful and where it stands on the page, and the invoice is analysed or needs action (ADR 0041, 0042). A document the gate stops, or that repeats an invoice the organization has already (the same sender, number and date, ADR 0047), gets no invoice and asks for action in the inbox, saying why (ADR 0043). A member who may edit documents can take one stopped as no invoice or as a repeat as an invoice all the same (`POST …/documents/{id}/analysis/take-as-invoice`): the analysis goes on, and the gate and the repeat step keep the decision in every later run (ADR 0048). For a document the analysis cannot read, failed on or took for several documents, such a member enters the invoice by hand (`POST …/invoices`): the values are corrections of an empty reading, judged by the same rules, and kept as the invoice's history (ADR 0049). Every run that is done writes an audit entry with its result and the model and prompt that read the document. The audit entries of an invoice keep the hash of its values and never the values, which are personal data and go with the document when it is deleted for good (ADR 0042). What the analysis made of each document an inbox page shows is read in one request, `GET …/documents/analysis?documentId=…` (being analysed, an invoice with its number and sender, no invoice with its kind, several documents, an invoice the organization has already, failed, cannot be analysed), so the page can ask again while a document is being analysed without reading its list anew. The invoices are read under `…/invoices` (list, search, counts, one invoice with its values) by everyone who may see the documents; an invoice whose document is in the trash is not read. Members who may edit documents correct a value (`PATCH …/invoices/{id}/values`, with an optional reason): the change is kept with its author and reason where it goes with the document, the invoice is judged again by the normalisation's and the assessment's rules without the model, every later run applies the correction too, and the audit entry `invoice.values_changed` names who changed which fields and why, with hashes and no values (ADR 0045). Their lists read the documents' arrival, trash and file name through a view the document module publishes (`document_standing`, ADR 0044). Members who may edit documents check an invoice and take the check back (`POST`/`DELETE …/invoices/{id}/check`): a checked invoice is read-only and its document stays out of the trash; the document module reads the check through a view the invoice module publishes (`invoice_standing`, ADR 0046). The steps are listed in [the analysis flow](flows/analysis.md). A file that is an exact copy of another gets no run until its doubt is cleared: a person kept it, or the other file was deleted for good.
- **PostgreSQL:** one shared schema. Each organization is a tenant; its rows carry `tenant_id` and row-level security admits only the tenant in the access token (ADR 0003, 0019, 0020). Every change to an organization's data writes a hash-chained audit entry in the same transaction (ADR 0004, 0016, 0018).
- **Redis:** counters of the rate limits on the public endpoints, on sending invitations, on checking and exporting the audit log, and on uploading documents (also their volume in bytes per organization and day), downloading them and starting a failed analysis again or taking a stopped document as an invoice, per member and per organization (ADR 0013, 0015, 0027, 0028, 0031), and the list of revoked sessions that every authenticated request checks (ADR 0012). Its availability is the API's availability.
- **Model:** the analysis asks Gemini through one interface of its own, on Google Cloud's `eu` endpoint with the backend's service account; the location and the endpoint are fixed in the code, no setting of an environment (ADR 0038). Every call is recorded with its prompt and schema version, the model's version, its token counts, its duration and the answer, behind row-level security and deleted with the document. Call A is the first step that asks: the document's kind, its number and dates, sender and recipient, each value as printed with its page, its label and the model's confidence; its prompt and schema are versioned files in the backend (`analysis/call-a/`). Call B follows only for a document the gate let through and that repeats no invoice, or one a person took as an invoice: the amounts, the payment and the tax notes, each as printed with its page, its label and its confidence (`analysis/call-b/`, ADR 0050). Locally, in tests and in CI a stand-in answers from recordings instead, one per file and prompt version, and nothing is sent to Google; the sample documents have theirs.
- **Cloud Storage:** one object per document original in `europe-west3`, named by organization and document, never public; the backend streams it after the same permission check as every request. No retention until the document is released; then a `Locked` retention until the end of its period, counted from the upload, which nobody can lift or shorten. A file is deleted only on a task in PostgreSQL, committed before the file is stored or with the row that is deleted, which a job in the backend does every five minutes, several instances at once taking different tasks (Cloud Scheduler triggers it in production, #294). Deleted objects stay restorable by operations for 30 days (soft delete) (ADR 0030, 0034). Locally fake-gcs-server stands in for it.
- **Secrets** come from Secret Manager as environment variables, never from the repository (ADR 0005).
