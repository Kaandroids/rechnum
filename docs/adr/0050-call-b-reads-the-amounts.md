# 0050. Call B reads the amounts, the payment and the tax notes

- Status: Accepted
- Date: 2026-11-25

## Context

An invoice so far has its identity and its parties (call A, ADR 0039), but no amounts. ADR 0039 planned a second call for the amounts, the payment and the tax notes, made only for documents that pass the gate. The product owner settled it on 2026-11-25 (#351, design canvas version 137, "Beträge, Zahlung und Steuer"), together with a plan of two pipelines: the first turns a document into an invoice, the second checks the invoice against the law and assigns its accounts and booking keys. This ADR is the first pipeline's part.

## Decision

**Where call B stands**

- It is the step after the repeat check: inspect, read (call A), gate, normalise, repeat, **read amounts (call B), normalise amounts**, locate, assess. A document that is no invoice, holds several documents or repeats one is not read by it, so it is not paid for.
- **The invoice is recorded only after call B,** with the run that reads it (ADR 0042): there is never an invoice without its amounts. While call B is outstanding the inbox says the document is being analysed; the invoice has no "Wird analysiert" status, which ADR 0039 planned for that time. That status comes back with the second pipeline, which works on an invoice that exists.
- A call of its own, not a larger call A: two small schemas read more accurately than one large one, and each step is versioned, recorded and replaced on its own (`call-b`, prompt and schema `v1`; ADR 0039).

**What call B reads, as printed**

Each value as call A gives it: the printed text, its page, the label printed beside it and the model's confidence; empty when it is not printed.

- *Amounts:* the currency; for each VAT rate its rate, net amount and tax; the totals net, tax and gross; each advance payment a final invoice takes off, with its net amount and tax (§ 14 Abs. 5 UStG); the amount payable.
- *Payment:* the due date, or the days it is due in; the cash discount's rate and its date or days; the payment method, chosen from a fixed list (transfer, direct debit, card, cash, PayPal, other) with the text it rests on; whether it is paid already (paid, collected by direct debit, open) with the text it rests on; IBAN, BIC and payment reference.
- *Tax notes:* each as printed: reverse charge (§ 13b), tax-free intra-community supply, small business (§ 19, § 34a UStDV), an exemption (§ 4), the margin scheme (§ 25a), travel services (§ 25), triangular trade (§ 25b), self-billing (Gutschrift, § 14 Abs. 2).
- *The supply:* a short description as printed (§ 14 Abs. 4 Nr. 5 UStG).
- *Not read:* line items, which a later pipeline reads; the payment terms as free text, whose dates and rates are read instead.

**The model reads, code computes**

A normalisation step after call B turns the printed text into values, as for call A:

- Amounts become exact decimals; a form that can be read two ways, such as `1.234`, is doubtful, never guessed. The currency becomes its ISO code; a sign shared by several currencies, such as `$` alone, is doubtful.
- Dates are read as call A's are; a due date or a cash discount date given in days is counted from the invoice date.
- Where the document prints only the gross amount and the rate, as a receipt up to 250 € (§ 33 UStDV) or a ticket (§ 34 UStDV) may, the tax and the net amount are computed from them. The cash discount's amount is computed from its rate.
- A computed value says so: it records the values and the rule it comes from, shows "=" and how it was computed, and its places are those of the values it comes from. It has no confidence and cannot be changed; it follows when a person changes a value it comes from.
- An IBAN's check digits and a BIC's form are checked.

**Checks of the reading**

They find values that are read wrongly; they are not legal checks. A check that fails marks the values it compared as doubtful, with what it found ("Netto und USt ergeben 1.479,05 €, gedruckt sind 1.546,97 €"); code never picks which of them is wrong. A check that needs a value the document does not print is left out.

1. For each rate, the net amount times the rate is the tax, within one cent.
2. The rates' net amounts and taxes add up to the totals.
3. Net plus tax is gross, within one cent for each rate.
4. Gross less the advance payments is the amount payable.
5. All amounts are in one currency.
6. Only a correction or a credit note has negative amounts.
7. A rate is one German law has known (0, 5, 7, 16, 19 %); where the document prints net and gross but no tax, the rate they imply must be one of them.
8. The IBAN's check digits hold.
9. The due date is not before the invoice date; the cash discount date is not after the due date.

The cent is a tolerance for rounding per line, which the law does not address. It is not a legal tolerance: the law knows none (UStAE 14.5 Abs. 20), and the second pipeline judges every cent. The thresholds on the model's confidence and the other doubts apply to call B's values as to call A's (ADR 0041).

**The tax case is a hint**

From the tax notes, whether tax is shown and the sender's country, code derives the tax case: regular, reverse charge, intra-community acquisition, small business, exempt, margin scheme or travel services, or unclear. It is shown with its reasons and the places they rest on. It is not changed by hand and raises no action: the booking key that follows from it is set in the second pipeline, by its account assignment, which gets the tax case and its reasons; a person changes the booking key there.

**On the screen**

- The invoice gets the groups Beträge, Zahlung and Steuer. Only the first group is open, as before. One rate shows net, tax and gross; several rates show a line for each first. A negative invoice is refunded: "Erstattung bis", not "Gutschrift", which names a kind of document.
- Call B's values are changed as call A's are (ADR 0045), and an invoice entered by hand (ADR 0049) gets them too.
- The list shows the gross amount, the due date or how it was paid, and the tax case, and filters by tax case, payment and currency.

## Consequences

- Each invoice costs a second model call; documents stopped at the gate do not.
- The sample documents carry call B's recorded answers as well as call A's; a new prompt version records them again (ADR 0039).
- Legal checks (§ 14 UStG and others), booking keys and accounts are the second pipeline, with its own decisions. The data they need is read here, so they read nothing again.
- An invoice with doubtful amounts needs action as one with a doubtful date does; the person corrects the value, and the checks run again on it.
