# 0018. Evidence for records and exports

- Status: Accepted (audit log export unsigned until signing exists: [0028](0028-exporting-the-audit-log.md))
- Date: 2026-10-21

## Context

As an archive (ADR 0016), rechnum must be able to show that a record existed with a given content at a given time, and that an export it handed out has not been changed since. Someone could alter an exported file and claim rechnum delivered it that way, or doubt that rechnum's own history is unaltered. At the same time, content is deleted after its retention period (ADR 0017), and GDPR does not allow keeping logs forever.

## Decision

- **Signed exports.** The manifest of every export (SHA-256 of each file) is signed with a rechnum key held in Google Cloud KMS (HSM-backed, never leaves KMS) and timestamped by a qualified trust service provider. A qualified electronic timestamp is presumed accurate in date and integrity (eIDAS Art. 41). The signature and the timestamp token are part of the export, with instructions to verify them.
- **Tamper-evident history.** The audit log is hash-chained (ADR 0004). Once a day, the head of each chain is signed and timestamped the same way, so a later change to the history, by anyone including rechnum, is detectable.
- **Evidence records instead of content.** After content is deleted, rechnum keeps only:

  | Record | Contents | Kept |
  |---|---|---|
  | Export receipt | organization, user who exported, time, manifest hash, signature, timestamp | 10 years |
  | Deletion log (ADR 0017) | kind and number of records, organization, year, rule, time | 10 years |
  | Daily chain signatures | hashes, signature, timestamp | 10 years |
  | Public keys | verification keys of all signing keys used | indefinitely |

  Ten years is the longest period in which a claim for damages can be brought regardless of knowledge (§ 199 Abs. 3 BGB). The few personal data in these records (the exporting user) are kept for the defence of legal claims (GDPR Art. 17(3)(e)). Public keys contain no personal data and are needed to verify old signatures.
- Signing keys are rotated; old keys can still verify but no longer sign.

## Consequences

- rechnum needs a contract with a qualified timestamp provider; each timestamp has a small cost (per export and one per chain per day).
- Exports and the daily signing job depend on KMS and the timestamp provider; when either is down, the export waits instead of going out unsigned.
- rechnum's evidence does not depend on keeping the content itself.
