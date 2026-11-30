# 0066. An invoice to a small business claims no input tax

- Status: Accepted
- Date: 2026-11-30

## Context

An organization keeps whether it is a small business under § 19 UStG (ADR 0064). A small business charges no VAT and cannot deduct the input tax of the invoices it receives (§ 19 Abs. 1 Satz 4 UStG). The account assignment keyed every regular invoice with input tax (401/402, ADR 0053), whoever received it, so a small business's books would claim input tax it may not deduct (#519).

## Decision

- **An invoice to a small business takes no key of input tax.** The assignment keys its positions with none, whatever their rate: it is booked at its gross amount. The run reads the setting when it takes the invoice, as it reads the chart and the lines of business.
- **An automatic account is a doubt there.** It computes input tax itself; on a small business's invoice it is `KEY_SMALL_BUSINESS`, information as every key doubt (ADR 0062).
- **A reverse charge or an acquisition is left to a person.** The small business owes their tax all the same, without deducting it, and DATEV's table has no key that says only that: no key, with `KEY_SMALL_BUSINESS`. An unclear tax case stays `KEY_TAX_CASE_UNCLEAR`.
- **A person's key is judged the same way.** A key of input tax (4xx) or an automatic account is `KEY_SMALL_BUSINESS`; none on a regular invoice fits whatever its rate. A § 13b or acquisition key a person gives is judged as before. The invoice module reads the setting through the view `small_business_standing` the analysis module publishes (ADR 0044).
- **Its sales are keyed as any.** A self-billing credit note is the organization's own sale (ADR 0057): its output-tax key is not about input tax.

## Consequences

- A changed setting counts for runs that start afterwards and for keys judged afterwards, as a correction or a person's choice judges them; earlier proposals keep their keys until the invoice is assigned again.
- The model's question for the account is unchanged: an automatic account it proposes for a small business is the doubt above, not a different prompt.
- `KEY_SMALL_BUSINESS` is the tenth key doubt the invoice window explains.
