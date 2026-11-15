# 0028. Exporting the audit log

- Status: Accepted
- Date: 2026-11-15

## Context

ADR 0024 decided what the export of the audit log contains: the filtered entries with the full copy of who acted, deleted accounts included, every field the hash covers, the position, the hash and the previous hash, and an audit entry of its own for every export. It is what a tax audit receives (GoBD, Datenzugriff). How the file is laid out, how it is requested and what happens when it cannot be delivered are still open.

## Decision

- **Requested with POST**, with the same filters as the list. Every export writes an audit entry, so it is not a safe request that a browser or proxy may repeat or prefetch.
- **One row per entry, oldest first**, as CSV (RFC 4180, UTF-8) with a header row. The columns are the fields the hash covers, written exactly as the hash reads them: the time as `YYYY-MM-DDTHH:MM:SS.ffffffZ` in UTC, the old and new values as the JSON text the database hashes, and empty cells for missing values. Then the position, the previous hash and the hash. Each row can be checked on its own, and consecutive rows against each other.
- **Values are written as they are.** A value that begins with `=`, `+`, `-` or `@` is not changed to keep a spreadsheet from reading it as a formula: any change would break the check of its hash. The file is meant to be imported into an audit tool, not opened by double-click; the page says so.
- **The export's own entry** (`audit_log.exported`, about the organization) records the filters, the number of entries exported and the position of the newest. It is written after the entries are read and is not part of the file it describes.
- **Delivered only once recorded.** The file is built in full and the entry committed before the response goes out, so an export that reached anyone is always in the log; one that fails before is not.
- **Limited like the check** (ADR 0027): 10 exports an hour for each member of an organization, 60 for each organization, counted apart from the checks.

## Consequences

- An export is held in memory while it is built. A log too large for that needs the export streamed or prepared in the background, with its own decision.
- An export that was recorded but did not arrive, because the connection broke, still appears in the log.
- Signing exports and handing out a receipt (ADR 0018) will cover this file without changing its rows.
