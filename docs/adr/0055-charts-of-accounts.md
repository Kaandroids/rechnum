# 0055. Charts of accounts: rechnum's standard and each organization's copy

- Status: Accepted; the standard rebuilt on DATEV's chart and its categories replaced by [0057](0057-skr03-from-datevs-chart.md); a chart is always in use since [0058](0058-every-organization-books-with-a-chart.md)
- Date: 2026-11-26

## Context

An organization books to SKR 03 or SKR 04 (#445) and often adapts it: its own accounts, names, accounts it never uses. The assignment of accounts (ADR 0053) reads each account's name, description and examples to find it. AutoFin, the product owner's earlier project, has 1,097 SKR 03 accounts, each with a category, a description that says what it is not for, at least five positive and five negative examples (the negative ones naming the right account), and whether it is an automatic account; reviewed in June 2026. Its SKR 04 has 93 accounts and is not usable. The product owner decided on 2026-11-26 (design canvas version 170, "Kontenrahmen").

## Decision

- **rechnum's standard SKR 03** comes from AutoFin's accounts, adapted to rechnum, as a versioned file in the backend (`charts/skr03-v1.json`, #455): each account's number, name, category, description, "Passt für" and "Passt nicht für" examples and whether it is automatic; the application reads the file strictly and checks it when it starts. Four of AutoFin's accounts (0038, 0120, 0180, 3970) are left out until checked, as AutoFin's source cut their names at a comma (#471). Which accounts are automatic is AutoFin's, not yet checked against DATEV's: AutoFin's lists disagree, and the check comes before the booking key relies on it (#471). SKR 04 follows with the same structure. The account numbers and names are DATEV's; whether rechnum may ship them goes to the legal review (#104).
- **Categories are rechnum's.** Each category says which invoices it applies to (direction, kind of invoice); for now they are AutoFin's three (expense, revenue, balance and other), built to grow. They are versioned and measured on sample invoices; organizations do not define their own. Subcategories of an organization's own may come later, under ours.
- **The standards are used as they are, and never changed** (decided 2026-11-26, design canvas version 182, replacing a copy made on choosing). An organization uses rechnum's SKR 03 directly, or **copies** a standard, or one of its copies, into a copy of its own with a name of its own, as many as it wants, and changes only its copies: name, category, description and examples of an account; its own accounts with a free four-digit number; an account marked as not used, which is never a candidate. A changed account of a copy can go back to the standard.
- **A copy keeps only what differs from its standard**: the accounts it changed, its own and the ones it does not use. Every other account is the standard's, so it needs no copy of its own and follows the standard. The standard's vectors are shared; only what a copy changes or adds is embedded for it (ADR 0054).
- **The chart in use** is a standard or one of the organization's copies: the analysis proposes accounts from it; rechnum's SKR 03 until the organization chooses another (ADR 0058, which replaced "none until one is chosen"). The charts, their accounts and the one in use are on a page of their own, "Kontenrahmen" (#457); the settings show which is in use. A copy in use cannot be deleted; deleting another asks first, and invoices assigned from it keep their accounts.
- **Automatic accounts stay as the standard says:** whether an account is one decides the booking key (ADR 0053).
- **Removing:** an organization's own account can be removed after a warning; invoices that use it keep it as it is. A standard account is marked as not used instead.
- **A new standard version** reaches whoever uses the standard, and the accounts a copy has not changed (decided 2026-11-26); changed and own accounts stay as they are.
- **Only SKR 03 can be used or copied** until SKR 04 has a standard; the page shows SKR 04 as coming. **Changing the chart in use** leaves invoices assigned before with their accounts, and earlier choices made in another chart are not learned from.
- **Every member sees the charts; owners and admins copy, change and choose them** (`UPDATE_ORGANIZATION`), each change recorded like the settings (ADR 0051).

## Consequences

- An organization starts with a complete, described chart, and keeps only what it changes; most never copy one.
- The descriptions and examples are part of the search: improving them improves the accounts proposed.
- A standard update needs to know which accounts an organization changed, which the copy records.
