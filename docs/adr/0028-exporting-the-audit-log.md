# 0028. Exporting the audit log

- Status: Accepted (no note on the page about opening the file, by [0060](0060-no-export-warning-on-the-audit-log-page.md))
- Date: 2026-11-15

## Context

ADR 0024 decided what the export of the audit log contains: the filtered entries with the full copy of who acted, deleted accounts included, every field the hash covers, the position, the hash and the previous hash, and an audit entry of its own for every export. It is what a tax audit receives (GoBD, Datenzugriff). How the file is laid out, how its rows are checked, how it is requested and what happens when it cannot be delivered are still open. ADR 0018 says exports are signed and wait while signing is unavailable; signing does not exist yet.

## Decision

- **Requested with POST**, with the same filters as the list. Every export writes an audit entry, so it is not a safe request that a browser or proxy may repeat or prefetch.
- **One row per entry, oldest first**, as CSV (RFC 4180, UTF-8) with a header row. The columns are the fields the hash covers, in the order the hash names them, then the previous hash and the hash. The time is written as `YYYY-MM-DDTHH:MM:SS.ffffffZ` in UTC and the old and new values as the JSON text the database stores. A missing value is an empty cell; an empty text is a quoted empty cell.
- **How a row is checked.** Its hash is the SHA-256, in lowercase hex, of the previous hash followed by the JSON text of one object: the fields from `id` to `new_value`, each present and `null` when missing, and the five name and address fields only when they are set (V11). The object is written as PostgreSQL writes `jsonb`: keys ordered by length and then bytewise, `": "` between key and value, `", "` between members, the position as a number, ids and the time as strings and the values as JSON. `audit_log_hash` (V11) is the reference. Every row can be checked this way on its own. Rows of an unfiltered export can also be checked against each other, each row's previous hash being the hash of the row before; a filtered export leaves out entries, so its rows are checked one by one.
- **Values are written as they are.** A value that a spreadsheet reads as a formula, beginning with `=`, `+`, `-`, `@`, a tab or a carriage return, is not changed: any change would break the check of its hash. Such values are refused where people enter them instead, in names and email addresses (#245). The file is meant to be imported into an audit tool, not opened by double-click; the page says so.
- **The export's own entry** (`audit_log.exported`, about the organization) records the filters, the number of entries exported and the head of the log when it was read: the newest position and its hash, whatever the filter. It is written after the entries are read and is not part of the file it describes. An unfiltered export is complete up to that head when its last row is the head.
- **Delivered only once recorded.** The file is built in full and the entry committed before the response goes out, so an export that reached anyone is always in the log; one that fails before is not, though it counts towards the limit.
- **At most 100,000 entries per export, and two exports at once per instance.** Exports are held in memory while they are built. A larger export is refused with a request to narrow the period as soon as it reaches more entries, without counting them all first; a third one while two are built is refused at once with `503` and `Retry-After`, rather than queued, since a waiting export would hold its database connection. The rate limits alone do not bound this: many members may export at the same moment.
- **Limited like the check** (ADR 0027): 10 exports an hour for each member of an organization, 60 for each organization, counted apart from the checks. A refused or failed export counts as well.
- **Unsigned until signing exists.** ADR 0018's rule that exports wait for their signature applies once signing exists; until then the audit log export goes out unsigned, so that the log can be handed over at all. The export's entry is its record meanwhile.

## Consequences

- Without a signature, a file that was changed after the export can only be told from the original by checking its rows against the log, not on its own.
- A description of the file for an audit tool (structure, types and meaning of the fields, GDPdU) goes with the signed export of ADR 0018 (#246).
- An export that was recorded but did not arrive, because the connection broke, still appears in the log.
- A log larger than the cap is exported period by period. Streaming the export, or preparing it in the background, needs its own decision.
