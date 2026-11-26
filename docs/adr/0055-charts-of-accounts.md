# 0055. Charts of accounts: rechnum's standard and each organization's copy

- Status: Accepted
- Date: 2026-11-26

## Context

An organization books to SKR 03 or SKR 04 (#445) and often adapts it: its own accounts, names, accounts it never uses. The assignment of accounts (ADR 0053) reads each account's name, description and examples to find it. AutoFin, the product owner's earlier project, has 1,097 SKR 03 accounts, each with a category, a description that says what it is not for, at least five positive and five negative examples (the negative ones naming the right account), and whether it is an automatic account; reviewed in June 2026. Its SKR 04 has 93 accounts and is not usable. The product owner decided on 2026-11-26 (design canvas version 170, "Kontenrahmen").

## Decision

- **rechnum's standard SKR 03** comes from AutoFin's accounts, adapted to rechnum, as a versioned file in the backend (`charts/skr03-v1.json`, #455): each account's number, name, category, description, "Passt für" and "Passt nicht für" examples and whether it is automatic; the application reads the file strictly and checks it when it starts. Four of AutoFin's accounts (0038, 0120, 0180, 3970) are left out until checked, as AutoFin's source cut their names at a comma (#471). Which accounts are automatic is AutoFin's, not yet checked against DATEV's: AutoFin's lists disagree, and the check comes before the booking key relies on it (#471). SKR 04 follows with the same structure. The account numbers and names are DATEV's; whether rechnum may ship them goes to the legal review (#104).
- **Categories are rechnum's.** Each category says which invoices it applies to (direction, kind of invoice); for now they are AutoFin's three (expense, revenue, balance and other), built to grow. They are versioned and measured on sample invoices; organizations do not define their own. Subcategories of an organization's own may come later, under ours.
- **Choosing a chart copies it.** The organization gets a full copy of the accounts and changes it freely; the standard's vectors are shared, not copied, and only what it changes is embedded for it (ADR 0054): name, category, description and examples of an account; its own accounts with a free four-digit number; an account marked as not used, which is never a candidate. A changed standard account can go back to the standard.
- **Automatic accounts stay as the standard says:** whether an account is one decides the booking key (ADR 0053).
- **Removing:** an organization's own account can be removed after a warning; invoices that use it keep it as it is. A standard account is marked as not used instead.
- **A new standard version** reaches the copies for the accounts an organization has not changed; changed and own accounts stay as they are.
- **Only SKR 03 can be chosen** until SKR 04 has a standard; the settings show SKR 04 as coming. **Changing the chart** gives a new copy; invoices assigned before keep their accounts, and earlier choices made in the other chart are not learned from.
- **Every member sees the chart; owners and admins change it** (`UPDATE_ORGANIZATION`), each change recorded like the settings (ADR 0051).

## Consequences

- An organization starts with a complete, described chart and changes only what differs.
- The descriptions and examples are part of the search: improving them improves the accounts proposed.
- A standard update needs to know which accounts an organization changed, which the copy records.
