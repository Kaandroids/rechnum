# 0052. Call C reads the positions

- Status: Accepted
- Date: 2026-11-26

## Context

An invoice so far has its parties, its identity and its amounts (calls A and B, ADR 0039, ADR 0050), but not what it charges for. Assigning accounts (ADR 0053) needs each position: what it is, how many, at what price and rate. The product owner settled on 2026-11-26 that the positions are read by the first pipeline, as they are part of reading the document, and that the second pipeline only assigns accounts to them (design canvas version 177, "Rechnung · Positionen und Konten").

## Decision

- **Call C is a step of the first pipeline, after call B:** inspect, read (call A), gate, normalise, repeat, read amounts (call B), normalise amounts, **read positions (call C), normalise positions**, locate, assess. It is recorded, versioned and replaced like the other calls (`call-c`, prompt and schema `v1`). The invoice is recorded after it, so it never exists without its positions; a call C that fails for good fails the run, as call B does.
- **What it reads, each as printed with its page and the model's confidence:** the description in full, the quantity, the unit, the unit price and whether it is net or gross, a discount printed on the line, the net amount, the VAT rate, and where printed the tax and the gross amount. Discounts and surcharges printed as lines of their own are positions. Deductions of advance payments on a final invoice are not: call B reads them (ADR 0050). It also reads how many positions the document has, so a cut-off answer is told from a complete one.
- **At most 120 positions in one call.** A position takes some 250 tokens of the answer, and an answer that is not streamed takes at most 32,768 (found while building it, #450; first planned as 200). A document with more is read up to the limit and needs action; the sum check cannot pass then. A person enters the rest, or continues despite it, which is recorded with their name as for a reading doubt (#433). Call C's answer may be longer than calls A and B's, which keep their limit. A position's fields carry no label: their column says what they are, and leaving it out keeps the answer short.
- **Code computes and checks, the model reads.** Amounts and quantities become exact decimals as in call B; a net amount not printed is computed from the quantity, the unit price and the line's discount, a gross unit price first made net by the line's rate. **The positions' sums per rate must match call B's net amounts and taxes per rate**, after the rounding call B allows: a cent, and half a cent for each line. If they do not, the invoice needs action: "The positions add up to … net, the invoice to …".
- **A position's values count like any value** (ADR 0041): its confidences take part in the average and the minimum, and a doubtful one needs action.
- **A person corrects positions as other values** (ADR 0045, #452): part by part (`positions[3].quantity`), each kept with who changed it and when, and judged again with every correction. A position keeps its place in call C's list, so each correction stays with its line. One a person adds takes the next place after every one read, added or removed; as many again as call C reads at most may be added, for the rest of a list cut off. One they remove has every part "not on the document": it keeps its place but is neither in the sum nor in the check, and with every line removed there is nothing to check. A new quantity, unit price or discount drops the printed amount where one can be computed from them. Once a person adds a position, the list is theirs: neither cut off nor short of the count call C gave, and its sum is checked against the invoice's amounts again.
- **Call C's sum says it read the document**: there is one also where it found no item lines, so the invoice window offers to add those it missed.
- **Known limit**: a correction belongs to a place in the list, not to a line's content. A later run whose call C reads the lines in another order or number applies it to whatever line has that place, as with call B's rates and advances; two people adding at the same moment take the same place.
- **A cut-off is told apart:** an answer that reaches its most tokens is taken as no positions read and more printed, so the run goes on and the invoice needs action, as for more than 120. A position with no amount, printed or computable, leaves the sum unchecked and is a finding of its own. Lines that say neither net nor gross pass if they make either.
- **A person can change, remove and add positions** in the invoice window. Each change is kept with the invoice and goes with its document; the audit entry keeps who, when and a hash, never the text (ADR 0042, ADR 0045). The sum check runs again after each change.
- **Positions are content of the invoice.** They are kept with it, go with its document (GDPR Art. 17), and are what a later AI assistant searches (ADR 0054).

## Consequences

- Reading an invoice costs one model call more; the document is sent once more, which is the largest part of the price.
- Invoices read before call C existed have no positions; reading them again gives them positions.
- The positions' sum check catches a position read wrongly or missed, which the amounts alone cannot.
