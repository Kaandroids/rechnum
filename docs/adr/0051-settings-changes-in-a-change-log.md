# 0051. What a change of the settings said goes in a change log, not in the audit log

- Status: Accepted
- Date: 2026-11-26

## Context

An organization keeps its tax ids and its sites in its settings (#442). Many of rechnum's organizations are sole traders: their head office can be their home address, their tax number their own. That is personal data (GDPR Art. 4), and it has to be erasable (Art. 17) once the organization goes. The audit log can never be changed and outlives what it records (ADR 0016), so what it keeps of a change stays for good. ADR 0042 settled the same question for invoices: the log keeps a hash, the content lives where it can go.

## Decision

- **The audit entry of a change of the tax ids or the sites says who changed what and when, never to what.** It names the fields that changed (`{"fields": ["street", "postcode"]}`) and, for a site, the site's id as its target; no name, address or tax id (decided 2026-11-26 by the product owner).
- **What the fields said before and after goes in a change log**, `organization_setting_changes`: one row per changed field, with who changed it and when. It is written in the same transaction as the change and the audit entry, never changed, and goes with the organization.
- **The thresholds keep their values in the audit entry**: two percentages say nothing about a person.

## Consequences

- The audit log proves that a site or a tax id changed, by whom and when, without saying the address; the change log says what it was, for as long as the organization exists.
- The audit log's details show which fields changed, not their values. Showing the values before and after needs the change log; a page for it comes when it is needed.
- Whether the field names may stay after an erasure goes to the legal review (#104), as for invoices.
