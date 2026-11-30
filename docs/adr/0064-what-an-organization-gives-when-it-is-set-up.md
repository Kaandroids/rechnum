# 0064. What an organization gives when it is set up

- Status: Accepted, what the settings keep amended by 0065
- Date: 2026-11-30

## Context

An organization was set up with its name alone. Everything the analysis needs from it came later, in the settings, if at all: its sites, to tell an invoice addressed to it (#442, #443); its lines of business, by which the account assignment proposes accounts from the chart (ADR 0053, #445); its tax ids. An organization that never opened the settings gets proposals made without knowing what it does, and no invoice can be told to be addressed to it.

ADR 0021 decided that the type of an organization (`COMPANY`, `ADVISOR_FIRM`, `BOOKKEEPING_FIRM`) is chosen when it is created and never changes, but only companies exist so far.

The product owner agreed the setup as a clickable prototype (design canvas "Organisation einrichten", version "v2 Vereinbart", ADR 0033).

## Decision

- **Four steps, after registration and for every new organization.**
  1. **Its type, first**, as it never changes (ADR 0021). A company can be chosen; a tax advisor or bookkeeping firm is shown, marked as coming, and cannot be chosen until mandates exist.
  2. **Name and head office, required.** The head office is the organization's first site, with street, postcode and city, in Germany as every site is for now (#442); an invoice addressed to it is told by it (#443). It takes the organization's name when it is set up and is a value of its own afterwards: the name invoices are addressed to can differ from the one the organization goes by, and each is changed where it is kept.
  3. **At least one line of business, required**, from rechnum's list or in the organization's own words, with the main one when there are several. The account assignment proposes accounts by them (ADR 0053); without one its proposals guess.
  4. **Tax ids, optional**: the VAT ID, the tax number, and whether the organization is a small business under § 19 UStG, which charges no VAT and cannot deduct input tax. Each can be added later in the settings.
- **One request, one transaction.** The steps are kept in the browser; the last sends everything, and the organization, its owner, its head office, its lines of business and its tax ids are created together or not at all. No organization is left half set up. The last step's button is busy while it is sent, so it is sent once.
- **Each module keeps its part.** The organization module creates the organization and its owner and publishes, in its transaction, that it was set up with these details; the analysis module, which keeps the sites, lines of business and tax ids, writes them as it handles the event in the same transaction. A refusal there rolls the whole setup back and is answered as the request's 400. So the dependency keeps running from the analysis to the organizations only (ADR 0001).
- **The settings' rules apply.** Each part is checked by the same rules as its setting, with the same messages, and writes the audit entry and the change-log entry its setting writes (ADR 0051). The rules take the organization as given, not from the member's token, so the setup and the settings share them: the organization has no id until it is saved, and the token names none yet. The chart of accounts is rechnum's SKR 03 until the organization chooses another (ADR 0058); the setup does not ask.
- **Required at setup, not held there.** The settings still let the head office and the lines of business be changed and removed. An organization without either, set up before or emptied since, is asked to complete them (#518).

## Consequences

- Every new organization has what the analysis needs from its first invoice on, unless it removes it in the settings later.
- Setting up takes four steps instead of one field. Only the type, the name, the head office and one line of business are required; the rest can wait.
- The small-business choice is a setting of its own, kept with the tax ids (#514); the account assignment takes it into account later (#519).
- Advisor and bookkeeping firms are chosen in the same first step once mandates exist; their own steps (their proof, ADR 0021) are decided then.
