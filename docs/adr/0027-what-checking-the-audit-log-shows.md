# 0027. What checking the audit log shows

- Status: Accepted
- Date: 2026-11-15

## Context

ADR 0024 lets owners and admins check the audit log's chain on request. It says the check answers whether every entry up to the newest is unchanged and linked, and that, until the signed head of ADR 0018 exists, it proves that no entry was changed. That is more than the chain can prove. Each entry's hash covers its position and its predecessor's hash, so a change breaks the link to the next entry, but someone with full access to the database can recompute the hashes after the change, and the chain is consistent again. The comment on `audit_log_first_broken_entry` (V9) says so; ADR 0024 does not. The check also recomputes every hash of the log, which grows with every change, so how often it runs needs a limit.

## Decision

- **A check answers whether the chain is consistent.** It names the first entry that does not match its hash, its predecessor's hash or the next position, or none, with the position of the newest entry checked and the time at which the database read the entries. It shows an entry changed or removed by someone who left the rest of the chain as it was. It does not show what someone with full access to the database did and then covered by recomputing the hashes after it: changing an entry, the newest included, removing one and renumbering the rest, or removing entries from the end. Those need the daily signed head of ADR 0018. Neither the API nor the page calls a consistent chain unchanged or complete.
- **The answer carries no separate verdict.** No broken entry means consistent; the client derives what it shows from that, so the two cannot disagree.
- **Checks are limited per member and per organization:** 10 an hour for each member of an organization, so that one member cannot use up the checks of the others, and 60 an hour for each organization, which bounds the load however many members it has. Like the other limits they are kept in code (ADR 0013).

## Consequences

- This replaces what ADR 0024 says a check answers and proves, in its decision on checking and in its consequences; how checks are made and who may make them stand.
- Once the signed head of ADR 0018 exists, the check can compare the chain with it and then say more: that nothing before the signed head was changed or removed.
- The yearly deletion of ADR 0017 will remove the oldest entries; the check then has to start at the oldest entry kept, whose predecessor is gone, instead of reporting it as broken.
