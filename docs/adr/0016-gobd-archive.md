# 0016. rechnum is the archive of its customers' records

- Status: Accepted (storing document originals specified by [0030](0030-storing-document-originals.md))
- Date: 2026-10-21

## Context

Companies upload their invoices to rechnum, their tax advisors (STB) work on them through a mandate (ADR 0004), and the results go on to DATEV. STB and client also talk to each other in rechnum. Under German tax law, invoices and other booking vouchers must be kept for 8 years (§ 147 AO, § 14b UStG, as shortened by the Bürokratieentlastungsgesetz IV), and records must not be changed in a way that hides their original content (§ 146 Abs. 4 AO, GoBD). Since the BMF letter of 14 July 2025, the structured part of an e-invoice (XRechnung, the XML in ZUGFeRD) is the original that has to be kept.

rechnum could leave the archive to the customer (DATEV or a document management system) and only process the invoices, or it could be the archive. Because the changes made by STBs and the communication between STB and client happen in rechnum and exist nowhere else, they have to be kept here.

## Decision

- **rechnum is the archive** for the records it holds: invoices, the changes made to them, and the messages between STB and client. It keeps them for the legal retention period (ADR 0017).
- **Originals are kept unchanged.** Uploaded and received files are stored byte for byte as they came in. For e-invoices the structured part is the original; data rechnum extracts from it is stored next to it and linked, never in its place.
- **Nothing is overwritten.** A change to a record creates a new version; the previous version stays. Every change is recorded in the audit log with who, when, what, and the old and new value (ADR 0004).
- **Append-only storage** for the audit log and messages: the application's database role cannot update or delete them. Document files go to object storage with a retention lock (Google Cloud Storage bucket lock), which prevents deleting them before their retention period ends.
- **Export at any time.** An organization can export its records per year as a package:
  - the original files, unchanged;
  - extracted invoice data and rechnum's processing (approvals, corrections) as tables with a description file that tax auditors' software can read (§ 147 Abs. 6 AO);
  - the change history and the messages;
  - a manifest with the SHA-256 of every file, signed and timestamped (ADR 0018).
- The transfer to DATEV is a separate feature for daily bookkeeping, not the archive export.
- rechnum processes these records on behalf of its customers (GDPR Art. 28). The terms of service (AGB) and the data processing agreement (AVV) describe the archive, its retention and its deletion; a lawyer and a data protection officer review them and this design before go-live.

## Consequences

- Data models for invoices and messages are versioned and append-only from the start; there is no "edit in place".
- Storage grows with every change; this is the price of a traceable history.
- Users cannot delete records before their retention period ends, not even by mistake.
- The exact description format for tax auditors (presumably the "Beschreibungsstandard für die Datenüberlassung", `index.xml`) is confirmed when the export is built.
