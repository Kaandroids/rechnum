---
name: review-security
description: Reviews a rechnum pull request for security and compliance against this project's rules - tenant isolation and row-level security, permissions, sessions, rate limits, GoBD records and GDPR. Use when asked for a security review of a pull request, or when review-pr runs it. Takes the pull request number.
---

# Review a pull request: security

Review pull request `$ARGUMENTS` for security and compliance. rechnum keeps invoices of many
organizations in one database; a leak between tenants, a lost record or personal data where it
does not belong is the worst outcome. Correctness and accessibility have their own reviews; stay
on security.

CI already scans for secrets (gitleaks), vulnerable dependencies (OSV-Scanner) and generic code
patterns (Semgrep). Do not repeat those; look for what only knowledge of this project finds.

## Read first

1. `gh pr view $ARGUMENTS --json title,body,files` and `gh pr diff $ARGUMENTS`.
2. The changed files in full, and the code that calls them. For a changed table, the migrations
   that define it, so you judge the state after the pull request, not the diff alone.
3. `backend/CLAUDE.md`, `frontend/CLAUDE.md` and the ADRs the change touches in `docs/adr/`.

## What to look for

**Tenant isolation (ADR 0003, 0019, 0020)**

- A new tenant-owned table without `tenant_id`, the entity's `@TenantId`, or row-level security
  policies that check the tenant; a table read across tenants that is not listed in
  `TenantIsolationTest` or not reached through `RowLevelSecurity`.
- Grants to `rechnum_app` wider than the code needs; `update` or `delete` on an append-only table.
- A tenant taken from anywhere but the access token's `org` claim: a path or body parameter, a
  header, a value from the client.
- Queries that run as `Superuser` or the owner role outside tests.

**Permissions (ADR 0007, 0022)**

- An endpoint without `@RequiresPermission` or `@WithoutOrganization`, or with a permission weaker
  than the action needs; `@WithoutOrganization` on something that touches an organization's data.
- Code that checks a role instead of a permission; a new role or permission not mapped in `Role`.
- An action on another member (role change, removal) that lets someone raise their own or an
  owner's rights, or remove the last owner.
- The frontend hiding something as the only protection: the API must refuse it as well.

**Sessions and tokens (ADR 0006, 0009–0012, 0019)**

- An endpoint that reads the refresh cookie without `POST` and the `Origin` check.
- A path that revokes a session without writing it to the revocation list, or that lets a request
  pass when Redis is down (fail closed).
- Tokens or session data in `localStorage`, URLs or logs; only the session hint may live in
  storage.
- In the frontend: data of one account or organization staying in memory after sign-out or a
  switch, and late answers of the previous session being applied to the next one.

**Abuse (ADR 0013, 0015)**

- A new endpoint that sends email, hashes passwords, or can be enumerated (accounts, invitations,
  tokens) without a rate limit; messages or timing that tell whether an email address exists.
- Tokens in links (invitations, password reset) that are guessable, reusable or not expiring.

**GoBD records (ADR 0016–0018)**

- A change to an organization's data without an `AuditEvent` published in the same transaction,
  or a direct write to `audit_log`.
- A record overwritten or deleted instead of versioned; an applied migration edited.
- Deletion outside the retention rules.

**GDPR**

- Personal data (email addresses, names, IP addresses) in log lines, error messages, URLs or query
  strings; log ids instead.
- Assets or calls to third parties (CDNs, fonts, analytics) from the app.
- Personal data kept longer than its purpose, or returned to users who should not see it, such as
  members' emails to a viewer.

**Frontend**

- `innerHTML`, `bypassSecurityTrust*`, or URLs built from user input without Angular's sanitizing.
- API calls to absolute URLs instead of relative `/api` (ADR 0005).

## Report

Return the findings as a JSON list in a fenced block, in the same shape as `/code-review`, so
review-pr reads all lanes alike; it rates and orders them:

```json
[
  {
    "file": "<repo-relative path>",
    "line": <line>,
    "summary": "<one sentence>",
    "failure_scenario": "<who does what, and what they get or break>",
    "fix": "<what to change>"
  }
]
```

`line` is null when the finding is about something missing, such as a policy no migration
defines; then `file` is where it belongs and `summary` says what is missing. Give no severity:
review-pr rates every lane's findings on one scale. No findings: an empty list
and one line saying so. Do not change any files.
