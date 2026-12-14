# Documents

Documents are taken in by upload, one file per request: a PDF, or an e-invoice as an XML file (ADR 0031, ADR 0069); the original is stored in Cloud Storage and locked only once the document is released (ADR 0030, ADR 0034).

## Uploading

```mermaid
sequenceDiagram
    actor Person as Accountant, admin or owner
    participant App as Backend
    participant Redis
    participant GCS as Cloud Storage
    participant DB as PostgreSQL
    Person->>App: POST /api/organizations/current/documents (file)
    App->>App: permission EDIT_DOCUMENTS, else 403 (before the file is read)
    App->>App: at most 20 MB (else 413)
    App->>App: begins with %PDF- (a PDF), or its first element is a UBL Invoice or CreditNote<br/>or a CII CrossIndustryInvoice (XML); else 415 with the reason<br/>NOT_AN_INVOICE (other XML) or UNSUPPORTED_TYPE
    App->>Redis: uploads per person, per organization, bytes per organization and day
    Redis-->>App: 429 with Retry-After when one is used up
    App->>DB: commit a task for the file (UPLOAD)
    App->>GCS: store documents/<organization>/<document><br/>(SHA-256 and CRC32C while it streams, never overwrites)
    GCS-->>App: checksum compared with the bytes sent
    App->>DB: in one transaction: take the task (else the job removed the file: 500),<br/>lock for this file's hash,<br/>look for the same file outside the trash,<br/>insert the row, audit entry document.uploaded,<br/>queue its analysis run (none for an exact copy)
    App-->>Person: 201 with the document, RECEIVED or NEEDS_ATTENTION
```

- The file is stored before its row is committed: a failure in between leaves a file nobody knows of, never a row without its file. So each upload first commits a task for its file, and the row's transaction removes it again: a task still there after an hour means the row never came, and a job deletes the file. A file is removed only on such a task, never because no row was found for it (`DocumentFileTasks`, every five minutes; triggered from Cloud Scheduler in production, #294).
- Two uploads of the same file at once wait for each other on a lock for that file's hash in the organization, so the second sees the first and is marked as its possible duplicate. The organization's audit lock is taken last, as for every change.
- An XML file is read only by the hardened parser, and only as far as its first element, at most 64 KB in: a document type declaration is refused, and nothing external is fetched (ADR 0069). What the file is (`kind`: PDF or XML) is kept with the row and named in the audit entry.
- What is recorded at receipt (name, kind, size, hash, uploader, time, end of the retention period) is never changed afterwards; the database refuses it too.
- The run of the document's analysis is queued in the same transaction (ADR 0039): a document that is committed has its run, and a failure to queue it fails the upload. A file marked as an exact copy gets no run until its doubt is cleared.

## Reading

| Step | Who | Endpoint |
|---|---|---|
| List a view of the inbox (inbox, action needed, trash), newest first, paged. "Action needed" is what people read for the view `ATTENTION`: documents in doubt as a copy (state `NEEDS_ATTENTION`) or stopped by the analysis (`actionReason`, ADR 0043) | Every member (`VIEW_DOCUMENTS`) | `GET /api/organizations/current/documents?view=…` |
| Search a view: a part of the file name, who uploaded it, since when (#317); paged like the list | Same | `POST …/documents/search` |
| Count the documents of each view, for the tabs; with a search, how many match in each | Same | `GET …/documents/counts`, `POST …/documents/search/counts` |
| List who uploaded documents, to filter by, named as the documents name them | Same | `GET …/documents/uploaders` |
| Read one document in whichever view it is, such as the original a copy was found to be | Same | `GET …/documents/{id}` |
| Download the original file | Same | `GET …/documents/{id}/file` |
| Read what the analysis made of the documents a page shows: being analysed, an invoice with its number and sender, no invoice with its kind, several documents, an invoice the organization has already (naming it and its document, to compare the two, or saying it is in the trash or deleted, ADR 0047), failed, cannot be analysed; 1 to 100 at a time, so the page asks again while one is being analysed. The inbox shows it under each document (not in the trash) and asks again every 5 s for those being analysed (#348); the document window asks for the kind of one the analysis did not take as an invoice (#399), and for the invoice and document one repeats, to compare the two as a copy is compared with its original (#343) | Same | `GET …/documents/analysis?documentId=…` |

- The backend streams the file from Cloud Storage after the permission check; there are no public or signed links (ADR 0030).
- It is always sent as a download of its kind (`application/pdf` or `application/xml`, `Content-Disposition: attachment`, a name ending in `.pdf` or `.xml`, `nosniff`), so a browser never shows it as a page of rechnum nor runs what a crafted file carries (ADR 0031, ADR 0069).
- The document window, and the invoice window (#345) with the same parts, shows the pages itself: PDF.js draws them into canvases only, with no text, annotation or link layer. PDF.js 6 compiles fonts without `eval` and runs no scripts outside its own viewer, which is not used. Its worker, fonts, CMaps and image decoders come from the app, never a CDN, and its JavaScript engine is not shipped. The download offers the file the window already fetched (ADR 0031, #267). The invoice window marks where a value stands with its own boxes over a drawn page, from the place stored with the value (#347).
- A document of another organization answers `404`, as one that does not exist.
- The search finds a part of the file name in any case; `%` and `_` are searched for as themselves, not as wildcards. Fixed SQL with parameters, never built from the search.
- A search term is often personal data, so it travels in the body of a `POST`, never in a URL that request logs, proxies or the browser's history keep (ADR 0036).
- The analysis result answers for the documents that have one: a document not analysed (an exact copy in doubt), in the trash (its run cancelled) or of another organization is left out, not refused. Ids are no personal data and stand in the URL (ADR 0036).

## Deciding

| Step | Who | Endpoint | Audit entry |
|---|---|---|---|
| Discard into the trash (not while its invoice is checked) | Accountant, admin or owner (`EDIT_DOCUMENTS`) | `POST …/documents/{id}/discard` | `document.discarded` |
| Restore from the trash | Same | `POST …/documents/{id}/restore` | `document.restored` |
| Keep a possible duplicate as a document of its own | Same | `POST …/documents/{id}/keep` | `document.kept` |
| Start a failed analysis again (not for a document in the trash, in doubt as a copy, or one that cannot be analysed) | Same | `POST …/documents/{id}/analysis/retry` | `document.analysis_retried` |
| Assign the accounts of its invoice again, as after a setting they depend on changed (#538): whatever changed, the accounts a person chose stay; not for an invoice checked or with a stopping doubt | Same | `POST …/documents/{id}/analysis/assign-accounts` | `invoice.accounts_assigned_again` |
| Take a document the analysis stopped as no invoice or as a repeat as an invoice all the same; the analysis goes on, and every later run keeps the decision (ADR 0048) | Same | `POST …/documents/{id}/analysis/take-as-invoice` | `document.taken_as_invoice` |
| Enter the invoice of a document the analysis cannot read by hand: its run failed, it cannot be analysed, or its file was taken for several documents; at least the number, the date and the sender's name, judged by the analysis's rules (ADR 0049) | Same | `POST …/invoices` with the document and the values | `invoice.created`, naming the person, entered by hand |
| Delete from the trash for good | Owner or admin (`DELETE_DOCUMENTS`) | `DELETE …/documents/{id}` | `document.deleted` (name, size, hash), `document.doubt_cleared` for each copy in doubt |

- A step that does not fit where the document is now answers `409`, as does a change by someone else at the same moment; each step checks the state it acts on. A document whose invoice is checked is neither discarded nor deleted (`409`, ADR 0046): the check is read through the view the invoice module publishes (`invoice_standing`), after the discard wrote its row, so a check made at the same moment is seen.
- A restored document returns to the state it had. One not yet taken for a copy is compared on restore, under the same lock as an upload, with the earliest exact copy outside the trash, leaving out its own copies, so an original never becomes a copy of its copy; one a person kept stays kept.
- Discarding an original leaves its copies in doubt: the person decides about them, and the document's window says that the original is in the trash (#267).
- Keeping clears the doubt; which document it was taken for a copy of stays recorded.
- The trash shows who discarded a document, until it is restored.
- The analysis follows these decisions in the same transaction (ADR 0039, [the analysis flow](analysis.md)): discarding cancels the document's runs, its invoice's account assignment too, and what a step gives afterwards is dropped; restoring queues a new run if the last one was cancelled or there never was one, unless the document is in doubt as a copy, and an account assignment the trash cancelled starts again (ADR 0056); a restore that starts a cancelled analysis or assignment again counts against the organization's limit on runs started again (429, the document stays in the trash); keeping a copy, or the deletion of the file it was compared with, queues its first run, at once or, for a copy in the trash, when it is restored.
- Deleting removes the row with its audit entry first, then the file. The row's transaction leaves a task for the file, removed once the file is deleted; a file that could not be deleted at once is deleted by the same job. Only documents in the trash can be deleted, which the database enforces too. A copy whose original is deleted can no longer be compared, so its doubt is cleared and recorded.

## Deleting from the trash

```mermaid
sequenceDiagram
    actor Person as Owner or admin
    participant App as Backend
    participant DB as PostgreSQL
    participant GCS as Cloud Storage
    Person->>App: DELETE /api/organizations/current/documents/{id}
    App->>App: permission DELETE_DOCUMENTS, else 403
    App->>DB: in one transaction: in the trash (else 409),<br/>its invoice not checked (invoice_standing, else 409),<br/>clear the doubt of each copy (document.doubt_cleared),<br/>delete the row (allowed from the trash only),<br/>its analysis runs and its invoice go with it,<br/>a task for its file,<br/>audit entry document.deleted (name, size, hash, copies)
    App->>GCS: delete documents/<organization>/<document>
    App->>DB: remove the task once the file is gone
    GCS-->>App: on a failure the task stays,<br/>and the job deletes the file later
    App-->>Person: 204
```

## States

```mermaid
stateDiagram-v2
    [*] --> Received: upload
    [*] --> NeedsAttention: upload of an exact copy
    NeedsAttention --> Received: keep as a document of its own,<br/>or its original is deleted for good
    Received --> Trash: discard (not while its invoice is checked)
    NeedsAttention --> Trash: discard
    Trash --> Received: restore
    Trash --> NeedsAttention: restore (as it was,<br/>or an exact copy is now outside the trash)
    Trash --> [*]: delete for good, or after the year following the discarding
```

Why the analysis stopped a document is apart from the state too: `actionReason` is `NOT_AN_INVOICE` or `SEVERAL_DOCUMENTS` once a run's gate stopped it, or `REPEATS_INVOICE` once its `repeat` step found that the organization has this invoice already (ADR 0047), and cleared by a later run that lets it through ([analysis](analysis.md), ADR 0043), or at once when a person takes it as an invoice (ADR 0048) or enters its invoice by hand (ADR 0049). Such a document is in the view "Action needed" as a copy in doubt is; one that repeats an invoice is listed as a duplicate, and is not let through by itself when the invoice it repeats goes to the trash later.

Being in the trash is apart from the state: a restored document returns to the state it had, unless restoring finds an exact copy outside the trash of one never taken for a copy (ADR 0031). Keeping, discarding and restoring need `EDIT_DOCUMENTS` (#262); deleting from the trash `DELETE_DOCUMENTS`, owners and admins only (#263). A document whose invoice is checked is neither discarded nor deleted until the check is taken back (ADR 0046). Later milestones add released and exported; released documents are locked and cannot be discarded (ADR 0034).
