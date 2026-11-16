# 0031. Taking documents in by upload

- Status: Accepted
- Date: 2026-11-16

## Context

The first step of invoice intake is getting documents into rechnum. The product definition foresees an email address per organization as well as uploads; the email address needs its own decisions (provider, address scheme, sender checks) and comes later. The screens were agreed on the design canvas: one list of documents, opened in a window with a preview, and an upload page (ADR 0029).

## Decision

- **Upload only, PDF only, for now.** A file is accepted when it begins as a PDF does (`%PDF-`) and is at most 20 MB; its declared type and name are not trusted. Each file is uploaded on its own request, so one rejected file does not fail the others. Email intake follows with its own decision.
- **Who may do what.** All members see the organization's documents (`VIEW_DOCUMENTS`). Accountants, admins and owners upload, discard, restore and keep documents (`EDIT_DOCUMENTS`), as ADR 0022 foresaw for working with invoices. Mandate scopes (ADR 0021) will be able to grant both.
- **States.** A document is *received* when it is taken in; it *needs attention* while something about it is in doubt; it is *discarded* when a person discards it. Discarding is a soft delete: the document leaves the working views and stays in the archive (ADR 0030) and the audit log; it can be restored. Later milestones add the states that follow (checked, released, exported).
- **Exact duplicates are flagged, never refused.** A file whose SHA-256 matches a document of the organization that is not discarded is taken in and marked as a possible duplicate of it, with the other document named. The person compares, then discards it or keeps it as a document of its own. Duplicates by content (the same invoice as another file) need the analysis and come with it.
- **Every change is in the audit log** (ADR 0016): `document.uploaded` with the file name, size and SHA-256; `document.discarded`, `document.restored`, and `document.kept` when a doubt is cleared.
- **Limits:** 300 uploads an hour per member of an organization and 2,000 per organization, kept in code like the other limits (ADR 0013, 0027).
- **Showing a PDF safely.** A PDF is untrusted input. The frontend draws it with PDF.js into a canvas, with scripts in the PDF switched off; the PDF.js worker is bundled, not loaded from a CDN. Downloads are sent as `application/pdf` with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`, so the browser never opens them as a page of rechnum.

## Consequences

- Photos, e-invoices as XML and email intake are not taken in yet; each needs its own decision.
- Files are not scanned for malware. They are never opened on the server and are drawn without scripts in the browser; a scan before go-live is decided with the infrastructure.
- The limits and the 20 MB bound need watching once real customers upload; a scanned year in one PDF is refused, with a message to split it.
