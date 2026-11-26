# 0053. Assigning accounts to an invoice's positions

- Status: Accepted
- Date: 2026-11-26

## Context

An organization books each position of an invoice to an account of its chart of accounts (SKR 03 first, ADR 0055), with a booking key (BU-Schlüssel). AutoFin, the product owner's earlier project, did this with an AI description of each position, a vector search for candidate accounts and an AI choice among them. Reviewed on 2026-11-26, its approach worked, its details did not: a fixed list of SKR 03 accounts offered on every invoice, silent fallbacks when the model chose an account outside the candidates, no learning from people's corrections. The product owner settled the design on 2026-11-26 (flow https://claude.ai/artifact/Fx7Y69ZbXV9Tk9H5ubhh7E, design canvas version 177). It is the second pipeline's first part; the legal checks follow later.

## Decision

**When it runs**

- On an invoice the first pipeline recorded, once no reading doubt is left or a person continued despite one (#433). Again for a position a person changed or added. The invoice shows "Wird kontiert" while it runs.
- Without a chart of accounts chosen (#445) it does not run, and the invoice says where to choose one.

**Its steps, each recorded, versioned and replaceable (ADR 0039)**

1. **Describe (HyDE).** One text call, without the document, describes each position in one or two sentences and gives its category (ADR 0055). Its prompt says what the description is for: finding the account this position is booked to in this organization; it gets the organization's lines of business and main line of business (#445), the invoice's counterparty (sender of an incoming, recipient of an outgoing invoice), the direction and the other positions. Positions with the same description are described once.
2. **Embed.** One request embeds all descriptions (ADR 0054); text and vector are kept with the position.
3. **Find candidates.** A vector search in the organization's active chart returns the ten nearest accounts of the position's category and direction. When it finds fewer than ten or none near enough, it widens to the direction alone, and the position records that it did. An account the organization marked as not used is never a candidate; no fixed accounts are added.
4. **Learn.** An account a person confirmed for the same counterparty and a similar position joins the candidates, marked as the earlier choice.
5. **Choose.** One call takes up to 30 positions with their candidates and the tax case of the invoice (ADR 0050) and returns for each the account, its confidence and the reason. More positions go in further calls of 30. **An account outside the candidates is a doubt, never replaced by another;** a position without an account needs action.
6. **Booking key by rule.** The BU key follows from the tax case and the account: none on an automatic account (Automatikkonto), whose tax is in the account; otherwise the key of the tax case and rate. A key that contradicts the tax case is a check, not a block (ADR 0050).
7. **Judge.** Each position's confidence is judged by the organization's thresholds (ADR 0041); no thresholds of its own.

**What a person does**

- The invoice window lists each position in one line: mark, description, account, booking key ("A" on an automatic account), net. Opened, it shows the details; "Warum?" shows the description, the reason and the candidates as numbers with their confidence, so a person sees what the model thought. "Bearbeiten" changes the position and its account in one dialog; "Entfernen" asks first; "+" adds a position.
- An account a person chose stands and is what learning uses; a position changed without a chosen account gets a new proposal.
- **No step of its own to confirm:** checking the invoice ("Als geprüft markieren", ADR 0046) confirms its accounts, and is possible once no position needs action.

## Consequences

- An invoice costs two text calls and one embedding request more, whatever its length up to 30 positions.
- The candidates, the choice and the reason of every position are kept, so a wrong account can be traced to the description, the search or the choice.
- Learning needs no training: confirmed choices are found again by the same search.
