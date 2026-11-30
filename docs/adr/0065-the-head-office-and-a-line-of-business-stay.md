# 0065. The head office and a line of business stay

- Status: Accepted
- Date: 2026-11-30

## Context

ADR 0064 requires a head office and at least one line of business when an organization is set up, but let the settings remove both afterwards and planned to ask an organization without them to complete them (#518). rechnum is not deployed: only local test organizations lack them, and the setup requires them from now on.

## Decision

Decided by the product owner on 2026-11-30, instead of #518:

- **The head office stays.** The settings do not remove it (`409`); another site is made the head office first. Other sites are removed as before.
- **At least one line of business stays.** Saving none is refused (`400`). An organization that has none, set up before the four steps, keeps none until it chooses one.
- The settings page offers neither: the head office has no Remove, and saving without a line of business says one is needed.

## Consequences

- What the setup requires, an organization keeps: an invoice is told to be addressed to it by its head office (#443), and the account assignment proposes accounts by its lines of business (ADR 0053).
- No hint asks organizations to complete their details; #518 is closed. Local test organizations get them through the settings page.
- Removing the head office no longer makes the oldest site left the head office; that step and its audit entry are gone from the removal.
