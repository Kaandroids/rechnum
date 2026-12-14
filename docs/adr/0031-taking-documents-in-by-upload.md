# 0031. Taking documents in by upload

- Status: Accepted (XML e-invoices are taken in besides PDFs and downloaded as `application/xml`, by [0069](0069-e-invoices-are-read-from-their-xml.md); files are read on the server for the analysis, by [0040](0040-reading-document-files-on-the-server.md); screens agreed as prototypes by [0033](0033-agreeing-screens-as-prototypes.md); the duplicate check locks per file instead of on the audit chain, #284; PDF.js 6 has no `isEvalSupported` and no scripting outside its viewer, so the two options are gone and their protection is built in, #267)
- Date: 2026-11-16

## Context

The first step of invoice intake is getting documents into rechnum. The product definition foresees an email address per organization as well as uploads; the email address needs its own decisions (provider, address scheme, sender checks) and comes later. The screens were explored on the design canvas: one list of documents, each opened in a window with a preview, and an upload page; they are agreed in the gallery of screen states before they are wired (ADR 0029).

## Decision

- **Upload only, PDF only, for now.** A file is accepted when it begins as a PDF does (`%PDF-`) and is at most 20 MB; its declared type and name are not trusted. Each file is uploaded on its own request, so one rejected file does not fail the others. Email intake follows with its own decision.
- **Who may do what.** All members see the organization's documents (`VIEW_DOCUMENTS`). Accountants, admins and owners upload, discard, restore and keep documents (`EDIT_DOCUMENTS`), as ADR 0022 foresaw for working with invoices. Owners and admins alone delete a discarded document for good (`DELETE_DOCUMENTS`), since a booking voucher deleted by mistake is the organization's loss under § 147 AO. Mandate scopes (ADR 0021) will be able to grant these.
- **States.** A document is *received* when it is taken in; it *needs attention* while something about it is in doubt; it is *discarded* when a person discards it. Discarding moves it to the trash (*Papierkorb*): it leaves the working views, can be restored, and is erased once the year after its discarding has ended, or earlier when an owner or admin deletes it for good there (ADR 0030). Later milestones add the states that follow (checked, released, exported).
- **Exact duplicates are flagged, never refused.** A file whose SHA-256 matches a document of the organization that is not discarded is taken in and marked as a possible duplicate of it, with the other document named. The check runs while the organization's lock is held, the one its audit entries are written under, so two copies uploaded at the same moment do not miss each other. The person compares, then discards it or keeps it as a document of its own. Duplicates by content (the same invoice as another file) need the analysis and come with it.
- **Every change is in the audit log** (ADR 0016): `document.uploaded` with the file name, size and SHA-256; `document.discarded`, `document.restored`, `document.kept` when a doubt is cleared, and `document.deleted` when it is deleted from the trash.
- **Limits**, kept in code like the other limits (ADR 0013, 0027), per person acting in an organization, member or advisor alike, and per organization: 300 uploads an hour per person, 2,000 an hour and 2 GB a day per organization. What is stored stays for years (ADR 0030), so the volume is bounded before it is taken in, not cleaned up after.
- **Showing a PDF safely.** A PDF is untrusted input. The frontend draws it with PDF.js into a canvas only: scripts in the PDF off (`enableScripting: false`), fonts not compiled with `eval` (`isEvalSupported: false`), no annotation or link layer, and the worker bundled rather than loaded from a CDN. PDF.js is kept current like every dependency. Downloads are sent as `application/pdf` with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`, so the browser never opens them as a page of rechnum.

## Consequences

- Photos, e-invoices as XML and email intake are not taken in yet; each needs its own decision.
- Files are not scanned for malware. They are never opened on the server and are drawn without scripts in the browser; a scan before go-live is decided with the infrastructure.
- The limits and the 20 MB bound need watching once real customers upload; a scanned year in one PDF is refused, with a message to split it.
