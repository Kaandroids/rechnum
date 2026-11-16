# 0030. Storing document originals

- Status: Accepted
- Date: 2026-11-16

## Context

Invoice intake begins (product definition, steps 1 and 2): documents arrive as PDF files, and their originals are records that have to be kept unchanged for their retention period (GoBD, § 147 AO). ADR 0016 decided that document files go to Google Cloud Storage with a retention lock; ADR 0017 set 8 years for invoices, ending on 31 December, followed by a yearly deletion. A lock on the whole bucket protects every object for the same time from its upload; it does not end on 31 December, and it cannot follow a period that later turns out to be longer.

## Decision

- **One object per document**, in a bucket in the EU (`europe-west3`), named by the organization and a random id (`documents/<organization>/<document>`), never by the file's own name, which stays in the database. Objects are never public and are never handed out as signed links: the backend streams them, after the same permission check as every other request (ADR 0022), so access follows the organization and the role as everything else does.
- **Each object is locked until its retention ends** (Object Retention Lock, mode `Locked`): until 31 December of the eighth year after the year it was taken in (ADR 0017). Nobody can delete or replace it before, rechnum included. A lock can be extended but not shortened; when the extracted invoice date or a later booking requires a longer period, the lock is extended. The yearly deletion removes objects whose lock has passed.
- **What is known about a document lives in the database**, in a table of its own with the organization's row-level security (ADR 0003, 0020): the file name as received, size, who took it in and when, its SHA-256 hash, the date its retention ends and its state. The hash is computed while the file is received and recorded in the audit entry of its intake, so the log ties the entry to exactly this file (see ADR 0016).
- **Locally and in tests**, `fake-gcs-server` stands in for Cloud Storage, in `compose.yaml` and through Testcontainers. It does not enforce retention locks; that the lock is set is checked against the request the backend sends, and that it holds is checked once in the staging environment before go-live.

## Consequences

- Deleting a document early, for example after a mistaken upload, is not possible; discarding hides it from the working views instead (ADR 0031), and the original stays until its period ends.
- Downloads and previews pass through the backend, which keeps access checks in one place at the cost of serving the bytes; documents are at most 20 MB (ADR 0031).
- The bucket and its object retention are set up with the infrastructure (Go-live), and the yearly deletion job learns to delete objects as well as rows.
- Storage costs grow with every document for 8 years; there is no cleanup before that.
