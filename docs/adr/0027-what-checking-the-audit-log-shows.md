# 0027. What checking the audit log shows

- Status: Accepted
- Date: 2026-11-15

## Context

ADR 0024 lets owners and admins check the audit log's chain on request and says that, until the signed head of ADR 0018 exists, the check "proves that no entry was changed". That is more than the chain can prove. Each entry's hash covers its predecessor's, so a change in the middle breaks every later link, but someone with full access to the database can recompute every hash after the change, and the chain is consistent again. The comment on `audit_log_first_broken_entry` (V9) says so; ADR 0024 does not. The check also recomputes every hash of a log that only grows, so how often it runs needs a limit.

## Decision

- **A check answers whether the chain is consistent.** It names the first entry that does not match its hash or its predecessor, or none, with the position of the newest entry checked and the time at which the database read the entries. It shows an entry changed or removed by someone who did not recompute the rest of the chain. It does not show entries removed from the end, nor a change followed by recomputing every later hash: those need the daily signed head of ADR 0018. Neither the API nor the page calls a consistent chain unchanged or complete.
- **The answer carries no separate verdict.** No broken entry means consistent; the client derives what it shows from that, so the two cannot disagree.
- **Checks are limited per member and per organization:** 10 an hour for each member, so that one member cannot use up the checks of the others, and 60 an hour for each organization, which bounds the load however many members it has. Like the other limits they are kept in code (ADR 0013).

## Consequences

- ADR 0024's statement that the check proves no entry was changed is replaced by this one; its other decisions stand.
- Once the signed head of ADR 0018 exists, the check can compare the chain with it and then say more: that nothing before the signed head was changed or removed.
