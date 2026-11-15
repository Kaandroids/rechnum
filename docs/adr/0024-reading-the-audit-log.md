# 0024. Reading the audit log

- Status: Accepted
- Date: 2026-11-15

## Context

Every change to an organization's data writes a hash-chained entry in its audit log (ADR 0004, 0016, 0018). Nobody can read it yet. Owners need it to see who changed what, and a tax audit needs it to trace the records (§ 146 Abs. 4 AO). ADR 0022's permission table has no entry for reading it.

An entry keeps a copy of who acted, so it still says so once the account is deleted (ADR 0017). So far that copy is the email address and the role; the name, asked for since #159, is missing. ADR 0017 also says that the copy of a deleted account is kept only because the law requires the record, and that access to it is restricted to audits and legal matters: once an account is erased on request, its data may only be processed for the purpose it was kept for (GDPR Art. 17(3)(b), Art. 18; § 35 BDSG).

## Decision

- **Permission.** A new permission, reading the audit log, for `ADMIN` and `OWNER`. It extends ADR 0022's table:

  | Permission | VIEWER | ACCOUNTANT | ADMIN | OWNER |
  |---|---|---|---|---|
  | Read the audit log, check its chain and export it | | | ✓ | ✓ |

- **The name in the copy.** Entries also keep the actor's first and last name at the time. The hash covers them only when they are set, so entries written before keep the hash they have and the chain stays intact.
- **Who is shown as the actor.**
  - An account that still exists is shown by the copy in the entry: name, else email address, with the role at the time. A member who left or was removed is still a rechnum user and is shown the same way.
  - A deleted account is shown as "Deleted account" with the role at the time. Its name and email address are not shown in the app.
  - The CSV export carries the full copy, deleted accounts included. It is what a tax audit receives (GoBD, Datenzugriff), the purpose the copy is kept for.
  - An entry without an actor, such as an invitation declined through its link, is shown by the address in the entry's values.
- **Reading.** Entries are listed newest first in pages, and can be filtered by area (the part of the action before the dot, such as `member` or `invitation`), by actor and by period. The export takes the same filters and includes each entry's hash.
- **Checking.** Owners and admins can check the chain on request. The backend recomputes it (`audit_log_first_broken_entry`) and answers whether it is complete and unchanged, with the first broken position if not, and the time of the check. The daily signed head of the chain (ADR 0018) is a separate step.

## Consequences

- An erased account disappears from the log in the app as from everywhere else, while the record stays complete for an audit.
- Whoever exports the log receives personal data of former users; the export is limited to owners and admins and its use to what the organization must keep the records for.
- The hash function changes once, in a migration that keeps old entries verifiable; a later field must follow the same rule (part of the hash only when set).
