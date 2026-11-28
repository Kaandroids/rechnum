# 0060. No export warning on the audit log page

- Status: Accepted
- Date: 2026-11-28

## Context

ADR 0028 writes the values of an exported audit log as they are, so that their hashes can still be checked: a value a spreadsheet reads as a formula, beginning with `=`, `+`, `-`, `@`, a tab or a carriage return, is not changed. Names and email addresses refuse such values where people enter them (#245), but not everything in the log does: a document's file name, for one, is recorded as uploaded. ADR 0028 therefore had the page say, under "Export", that the file is to be imported into an audit tool rather than opened by double-click. In the page's redesign (ADR 0059) the product owner decided the note should go: under the primary action it read as small print that every visit had to pass, for a step that only the auditor's tools take.

## Decision

- **The audit log page shows no note on how to open the export.** The export itself is unchanged: values as they are, the same file name, its own entry in the log (ADR 0028).
- **The risk is accepted, not removed.** A person who opens the file by double-click in a spreadsheet may have a value read as a formula. The export is a file for audit tools, which import CSV as text; owners and administrators, the only ones who can export, take it for that purpose.

## Consequences

- ADR 0028's "the page says so" no longer holds; the rest of ADR 0028 stands.
- Should the export be offered for other uses, such as a spreadsheet of the log, it needs its own format, not this file with a note.
