# 0024. Reading the audit log

- Status: Accepted (what a check shows and how often it runs specified by [0027](0027-what-checking-the-audit-log-shows.md), export specified by [0028](0028-exporting-the-audit-log.md), what an entry is about and several areas by [0059](0059-naming-what-an-audit-entry-is-about.md))
- Date: 2026-11-15

## Context

Every change to an organization's data writes a hash-chained entry in its audit log (ADR 0004, 0016, 0018). Nobody can read it yet. Owners need it to see who changed what, and a tax audit needs it to trace the records (§ 146 Abs. 4 AO). ADR 0022's permission table has no entry for reading it.

An entry keeps a copy of who acted, so it still says so once the account is deleted (ADR 0017). Since #116 that copy is the email address and the role, and the email address is part of the entry's hash; the name, asked for since #159, is missing. ADR 0017 also says that the copy of a deleted account is kept only because the law requires the record, and that access to it is restricted to audits and legal matters: once an account is erased on request, its data may only be processed for the purpose it was kept for (GDPR Art. 17(3)(b), Art. 18; § 35 BDSG).

## Decision

- **Permission.** A new permission, reading the organization's audit log, for `ADMIN` and `OWNER`. It extends ADR 0022's table; the code's permission list stays the one complete list:

  | Permission | VIEWER | ACCOUNTANT | ADMIN | OWNER |
  |---|---|---|---|---|
  | Read the organization's audit log, check its chain and export it | | | ✓ | ✓ |

  It covers the log as a whole. The history of a single record, such as an invoice, shown with that record follows the record's own permission, decided with that record. Advisors' access to a client's log is decided with mandates (#194).
- **The copy of who acted.** Besides the email address and the role, entries keep the actor's first and last name at the time. This extends ADR 0017's list by the email address, which entries already hold and which identifies an actor without a name. The hash covers the name only when it is set, so entries written before keep the hash they have and the chain stays intact; a later field follows the same rule.
- **Deleted accounts in the app.** Whether an account still exists is asked from the identity module once per page of entries (account deletion removes the account, ADR 0017).
  - An existing account is shown by the copy in the entry: name, else email address, with the role at the time. A member who left or was removed is still a rechnum user and is shown the same way.
  - A deleted account is shown as "Deleted account" with the role at the time, wherever it appears in an entry: as the actor, as the member an entry is about, or in its values. Its name and email address are not shown in the app.
  - An entry without an actor, such as an invitation declined through its link, is shown by the address in the entry's values, unless it is that of a deleted account.
- **Reading.** Entries are listed newest first in pages, and can be filtered by area (the part of the action before the dot, such as `member` or `invitation`), by actor and by period.
- **Export.** A CSV of the filtered entries, with the full copy of who acted, deleted accounts included: it is what a tax audit receives (GoBD, Datenzugriff), the purpose the copy is kept for. Each row carries every field the hash covers, its position, its hash and the previous hash, so the entries can be checked against each other and against the database. Every export writes its own audit entry with who exported which filters. Signing exports and handing out a receipt (ADR 0018) is a separate step that will cover this export too.
- **Checking.** Owners and admins can check the chain on request. The backend recomputes it (`audit_log_first_broken_entry`) and answers whether every entry up to the newest is unchanged and linked, with the first broken position if not, and the time of the check. This does not show entries removed from the end of the chain; that needs the daily signed head of ADR 0018, so the page does not call the log complete.

## Consequences

- An erased account disappears from the log in the app as from everywhere else, while the record stays complete for an audit.
- Whoever exports the log receives personal data of former users; the export is limited to owners and admins, recorded in the log itself and limited in use to what the organization must keep the records for.
- Until the signed head of ADR 0018 exists, the check proves that no entry was changed, not that none was removed at the end.
