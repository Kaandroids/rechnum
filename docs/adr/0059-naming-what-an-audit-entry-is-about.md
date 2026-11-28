# 0059. The audit log names what an entry is about by resolving it live

- Status: Accepted
- Date: 2026-11-28

## Context

The audit log page (ADR 0024) is to say in a sentence what happened, such as "test@test.com hat für Position 3 der Rechnung Kaiser Bürobedarf GmbH · RE-2026-11-4711 das Konto gewählt." An entry about an invoice or a document holds only its target's type and id, and for a document the file name it recorded; it never holds an invoice's values, which are personal data that go with the document (GDPR Art. 17, ADR 0042), while the log itself can never be changed (§ 146 Abs. 4 AO, GoBD). The page also groups the log in tabs, some of which cover several areas, such as the settings (`organization`, `analysis`, `audit_log`).

## Decision

- **What an entry is about is resolved when the page is read, never stored in the log.** An entry whose target is an invoice or a document carries `about`: the invoice's and the document's ids, the sender's name and the invoice's number as printed, and the document's file name. A document's entry names the invoice read from it, if any; an invoice's entry its document. A document in the trash still exists and is named.
- **What is gone names nothing.** Once a document is deleted for good, its entries and those of its invoice have no `about`; the app falls back to what the entry itself recorded. The entries stay unchanged.
- **Once per page, one query for each kind,** inside the organization's row-level security like the rest of the page.
- **The organization module asks, the invoice module answers.** The organization module, which serves the log, declares `AuditSubjects`; the invoice module implements it, since it may read both invoices and the documents' published view (ADR 0044) and already depends on the organization module.
- **Only for readers who may see documents** (`VIEW_DOCUMENTS`, which also covers invoices): the log as a whole does not open its targets (ADR 0024). Every role that reads the log holds it today; an advisor's access through a mandate (#194) may not.
- **Several areas at once.** The filter by area, of the page and of the export, takes several areas comma-separated, at most ten, and reads an entry in any of them; one area works as before. An export records the areas as given, as one text (`"area": "member,invitation"`), so an export of one area is recorded as before.

## Consequences

- The page says what an invoice was called for as long as its document is kept, and never afterwards, without the log holding a value.
- What the page shows of an older entry can change: a corrected sender or number is shown as it is now, not as it was when the entry was written. What it was then is in the invoice's changes (ADR 0045).
- The export is unchanged: it holds the entries as written, without `about`.
