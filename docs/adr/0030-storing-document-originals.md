# 0030. Storing document originals

- Status: Accepted
- Date: 2026-11-16

## Context

Invoice intake begins (product definition, steps 1 and 2): documents arrive as PDF files, and those that are booking vouchers have to be kept unchanged for their retention period (GoBD, § 147 AO). ADR 0016 decided that document files go to Google Cloud Storage with a retention lock; ADR 0017 set 8 years for invoices, starting at the end of the year the voucher belongs to, followed by a yearly deletion.

When a file arrives, it is not known yet whether it is a booking voucher at all, nor which year it belongs to: a newsletter, a wrong upload or a letter with health data are no records and must stay erasable (GDPR Art. 17), and an invoice of 2020 uploaded in 2026 ends its period earlier than one of 2026. A lock that cannot be lifted, set on arrival, would keep all of them for 8 years from the upload, and a lock can only ever be extended.

## Decision

- **One object per document**, in a bucket in the EU (`europe-west3`), named by the organization and a random id (`documents/<organization>/<document>`), never by the file's own name, which stays in the database. Objects are never public and never handed out as signed links: the backend streams them after the same permission check as every other request (ADR 0022).
- **Kept from arrival, locked once it is released.** On arrival a document gets a retention that cannot be removed by rechnum's application (Object Retention Lock, mode `Unlocked`): the application's service account may neither delete it nor shorten its retention. It lasts provisionally until the end of the eighth year after the year of arrival. Once the document is released for booking (the release step of a later milestone, after it was checked and, where the organization asks for it, by a second person), its retention is set from the voucher's own year and switched to `Locked`, which nobody can shorten or remove, rechnum included; a longer period found later extends it. Locking at release rather than at the check means a document is looked at twice before its lock can never be lifted; until then the application cannot delete it either.
- **Erasing what is no record** stays possible before release: a document a person has discarded as no booking voucher, or whose erasure is required (GDPR Art. 17, the end of a contract), can be removed through a separate operations role, with an audit entry, never by the application itself. The cases and the review of such requests are part of the legal review before go-live (#104).
- **Retention ends at the start of 1 January, German time**, after the last year of the period (§ 147 Abs. 4 AO), so a lock never ends on 31 December itself.
- **The order of a document's arrival:** the file is stored first, without a retention; then its row, its audit entry and its state are committed together; then its retention is set. A file without a committed row is removed after an hour; a row whose retention is not set yet is retried until it is. So there is never a retained file without a record of it, nor a record without its file.
- **What is known about a document lives in the database**, in a table of its own with the organization's row-level security (ADR 0003, 0020): the file name as received, size, who took it in and when, its SHA-256 hash, the end of its retention and its state. The hash is computed while the file is received and recorded in the audit entry of its intake, so the log ties the entry to exactly this file (ADR 0016).
- **Locally and in tests**, `fake-gcs-server` stands in for Cloud Storage, in `compose.yaml` and through Testcontainers. It does not enforce retention; that the retention is requested as decided is checked on the request the backend sends, and that it holds is checked once in the staging environment before go-live.

## Consequences

- The application cannot delete a document; discarding hides it from the working views (ADR 0031), and its file stays until its retention ends or the operations role erases it.
- Downloads and previews pass through the backend, which keeps access checks in one place at the cost of serving the bytes; documents are at most 20 MB (ADR 0031).
- The bucket, its object retention, the service accounts' permissions and the operations role are set up with the infrastructure (Go-live). The yearly deletion learns to delete files as well as rows, and two small jobs remove files without a row and retry retentions not set yet.
- A record type is added to ADR 0017's table in effect: documents not released keep the provisional period unless erased as above. A released document found to be wrong is not deleted; it is corrected by a new entry (GoBD), and both stay.
