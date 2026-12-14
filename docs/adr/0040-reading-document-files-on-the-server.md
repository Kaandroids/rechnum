# 0040. Reading document files on the server

- Status: Accepted (XML files are read the same way, by a hardened parser, by [0069](0069-e-invoices-are-read-from-their-xml.md))
- Date: 2026-11-20

## Context

ADR 0031 kept the server from ever opening an uploaded file: a PDF is untrusted input, so the backend only checked its first bytes and stored it, and the browser drew it. The analysis (ADR 0039) cannot work that way. It has to know whether a file opens at all, how many pages it has and which of them carry text, and it needs the text of each page with its position: to prove that a value the AI read is printed on the document, and to show the user where. Later it also reads the e-invoice a PDF carries as an attachment.

## Decision

- **The backend reads PDFs, and only reads them.** It uses Apache PDFBox, kept current like every dependency. Nothing is rendered to an image, no script in the file runs, no form is filled, and nothing a file refers to is fetched.
- **Reading is bounded where it can be.** A document may have 20 MB (ADR 0031) and 50 pages: a longer file is a collection that belongs split up, and its user is told right after the upload. Besides these there are guards against files made to exhaust the reader, far above what a document made to be read needs: on the size of what a file unpacks to and on the effort of drawing its pages (instructions followed and time taken). What a part of a file is, is never taken from the label the file gives it, and no number the file states about itself is believed. A file over a limit ends as "cannot be analysed"; it stays stored and can be shown and downloaded as before.
- **A file that breaks the reader breaks only the analysis.** No limit inside one process stops every crafted file: a parser cannot be made to give up on time or memory reliably. So files are read by the analysis worker, which in production runs apart from the instances that answer users (#294), and a step's attempt is recorded before the step starts. A file that takes the worker down has used an attempt when the worker comes back, and after the last attempt it ends as "cannot be analysed" instead of being read forever.
- **What cannot be read is said plainly.** An encrypted or broken file, or one over a limit, is a failure that trying again does not cure: it gets no analysis and no retry is offered, and the document says why. A failure that may pass, such as the worker stopping, is tried again (ADR 0039).
- **No password is ever asked for or stored** to open a file.

## Consequences

- ADR 0031's rule that files are never opened on the server ends; its rules for showing a PDF in the browser stay.
- A parser of untrusted files is now part of the backend. Its updates matter as security fixes, and the limits are covered by tests with files made to break them.
- The worker needs a deployment of its own, the same image started for the analysis only. Locally and in tests it runs inside the backend.
- Files are still not scanned for malware; that stays a decision for go-live.
- Pages without text, such as scans, give no positions. Reading their text is a decision of its own (#353).
