# 0066. An invoice to a small business claims no input tax

- Status: Accepted
- Date: 2026-11-30

## Context

An organization keeps whether it is a small business under § 19 UStG (ADR 0064). A small business charges no VAT and cannot deduct the input tax of the invoices it receives (§ 19 Abs. 1 Satz 4 UStG). The account assignment keyed every regular invoice with input tax (401/402, ADR 0053), whoever received it, so a small business's books would claim input tax it may not deduct (#519).

## Decision

One rule judges a small business's keys, for the assignment's proposal and a person's choice alike (`SmallBusinessKeys` in the invoice module, which the analysis module calls):

- **Its purchases take no key of input tax.** The positions of an invoice to it are keyed with none, whatever their rate: it is booked at its gross amount. The run reads the setting when it takes the invoice, as it reads the chart and the lines of business.
- **Its sales take none either.** A self-billing credit note is its own sale (ADR 0057); a small business charges no VAT, so it takes no output-tax key.
- **An automatic account, or any key a person gives, is a doubt there:** `KEY_SMALL_BUSINESS`, information as every key doubt (ADR 0062). An automatic account computes input or output tax itself.
- **A reverse charge or an acquisition is always a person's.** The small business owes their tax all the same, without deducting it (§ 13b UStG; § 1a and § 19a UStG for an acquisition). DATEV books such a case with a key and a further booking key that rechnum does not keep, and none of its three-digit keys says it alone: no key, and `KEY_SMALL_BUSINESS` whatever key a person gives, for them to settle in the books.
- **An unclear tax case is judged as any** (`KEY_TAX_CASE_UNCLEAR`).
- The invoice module reads the setting for a person's key through the view `small_business_standing` the analysis module publishes (ADR 0044).

## Consequences

- A changed setting counts for runs that start afterwards and for keys judged afterwards, as a correction or a person's choice judges them. An invoice assigned before keeps its keys: no change of a setting assigns invoices again by itself, as it is rare and would cost model calls nobody asked for. Since #538 the settings the assignment reads (the chart in use, the lines of business, being a small business) are part of what starts a run again when the invoice changes, and a person can assign an invoice's accounts again from its menu; the settings say so when changed.
- The model's question for the account is unchanged. Since #539 an automatic account is no candidate of a small business's positions at all, also not as an account a person chose before: rules leave it out, not the prompt. Should the model still answer one it was not offered, it is the doubt above and that of an account not among the candidates.
- The doubt on a reverse charge or an acquisition is information: the invoice can be checked without its tax being keyed, as for the other key doubts a person settles.
