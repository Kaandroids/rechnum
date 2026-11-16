# 0017. Retention periods and yearly deletion

- Status: Accepted (showing a deleted actor in the audit log specified by [0024](0024-reading-the-audit-log.md); periods of documents counted from their upload by [0034](0034-locking-documents-only-at-release.md))
- Date: 2026-10-21

## Context

rechnum archives its customers' records (ADR 0016). Tax law sets minimum retention periods but no obligation to delete afterwards. GDPR does require deleting personal data once it is no longer needed (Art. 5(1)(e)), and grants erasure on request (Art. 17) except where a legal obligation requires keeping the data (Art. 17(3)(b)); such data is then only restricted (Art. 18, § 35 BDSG). Retention periods start at the end of the calendar year in which a record was created (§ 147 Abs. 4 AO), so all of them end on 31 December.

## Decision

- **Retention periods:**

  | Record | Period | Basis |
  |---|---|---|
  | Invoices and other booking vouchers, their extracted data and change history | 8 years | § 147 Abs. 1 Nr. 4, Abs. 3 AO; § 14b UStG |
  | Messages between STB and client | 6 years | Business correspondence, § 147 Abs. 1 Nr. 2 and 3 AO |

  Each record carries the date its period ends.
- **Yearly deletion.** Every January, rechnum deletes the records whose period ended on the previous 31 December. The terms of service (AGB) say so; customers who need records longer, for example for an ongoing tax audit (§ 147 Abs. 3 Satz 5 AO) or an STB's own 10-year file duty (§ 66 StBerG), export them before. There is no legal hold.
- **Notice in October.** Organizations get an email in October that names what will be deleted in January and links to the export (ADR 0016).
- **Deletion log.** Every deletion is recorded: what kind of record, how many, for which organization and year, by which rule, when. It does not contain the deleted content (ADR 0018).
- **Deleting a user account:**
  - Login data is deleted at once: email, password hash, sessions, tokens.
  - Audit log entries and messages written by the user stay until their own records are deleted. Instead of a reference to the deleted account, they keep a small copy of who acted (name, role, organization at that time), so the history stays traceable (§ 146 Abs. 4 AO). Access to it is restricted to audits and legal matters.
- **Leaving an organization** ends the membership and access. The organization's records, including what the user did in them, stay with the organization.
- **Data rechnum controls itself** (accounts, its own security logs) is kept only as long as needed. Expired sessions, refresh tokens, password reset tokens and registration links are deleted shortly after they expire (extends #30).

## Consequences

- One scheduled job per year deletes customer records; it must be idempotent and log what it did.
- Customers depend on the October notice and the export; both are part of the go-live scope.
- The terms of service, the AVV and the October email need legal review before go-live.
- A record type added later needs its retention period decided and added to the table above.
