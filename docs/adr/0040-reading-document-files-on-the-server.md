# 0040. Reading document files on the server

- Status: Accepted
- Date: 2026-11-20

## Context

ADR 0031 kept the server from ever opening an uploaded file: a PDF is untrusted input, so the backend only checked its first bytes and stored it, and the browser drew it. The analysis (ADR 0039) cannot work that way. It has to know whether a file opens at all, how many pages it has and which of them carry text, and it needs the text of each page with its position: to prove that a value the AI read is printed on the document, and to show the user where. Later it also reads the e-invoice a PDF carries as an attachment.

## Decision

- **The backend reads PDFs, and only reads them.** It uses Apache PDFBox, kept current like every dependency. Nothing is rendered to an image, no script in the file runs, no form is filled, and nothing a file refers to is fetched.
- **Reading is bounded**, so that a crafted file cannot take the service down: a limit on pages, on the time one file may take and on the memory it may use, besides the 20 MB a file may have (ADR 0031). A file over a limit ends as "cannot be analysed"; it stays stored and can be shown and downloaded as before.
- **Outside requests.** Files are read in the analysis, never while a user waits for an answer, so a slow file delays no one.
- **What cannot be read is said plainly.** An encrypted or broken file gets no analysis and no retry; the document says why.
- **No password is ever asked for or stored** to open a file.

## Consequences

- ADR 0031's rule that files are never opened on the server ends; its rules for showing a PDF in the browser stay.
- A parser of untrusted files is now part of the backend. Its updates matter as security fixes, and the limits are covered by tests with files made to break them.
- Files are still not scanned for malware; that stays a decision for go-live.
- Pages without text, such as scans, give no positions. Reading their text is a decision of its own (#353).
