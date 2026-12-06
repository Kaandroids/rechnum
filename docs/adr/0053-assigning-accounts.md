# 0053. Assigning accounts to an invoice's positions

- Status: Accepted; it runs for every organization since [0058](0058-every-organization-books-with-a-chart.md); the model chooses among the candidates only since [0068](0068-the-model-chooses-among-the-candidates-only.md)
- Date: 2026-11-26

## Context

An organization books each position of an invoice to an account of its chart of accounts (SKR 03 first, ADR 0055), with a booking key (BU-Schlüssel). AutoFin, the product owner's earlier project, did this with an AI description of each position, a vector search for candidate accounts and an AI choice among them. Reviewed on 2026-11-26, its approach worked, its details did not: a fixed list of SKR 03 accounts offered on every invoice, silent fallbacks when the model chose an account outside the candidates, no learning from people's corrections. The product owner settled the design on 2026-11-26 (flow https://claude.ai/artifact/Fx7Y69ZbXV9Tk9H5ubhh7E, design canvas version 177). It is the second pipeline's first part; the legal checks follow later.

## Decision

**When it runs**

- On an invoice the first pipeline recorded, once no reading doubt is left or a person continued despite one (#433). Again for a position a person changed or added. The invoice shows "Wird kontiert" while it runs.
- Every organization books with a chart (ADR 0058, which replaced "without a chart of accounts chosen (#445) it does not run"): rechnum's SKR 03 until it chooses another.
- **Until rechnum knows an invoice's direction,** every invoice is taken as incoming, as the tax case already does (ADR 0050). The direction comes with the check whether an invoice is addressed to the organization (#443); outgoing invoices are assigned after that.
- **A late answer is not applied.** Each run records the invoice's and each position's state it started from. Its result is applied to a position only if the invoice is not checked and the position is unchanged since; an account a person chose is never overwritten. Otherwise the result is kept for tracing and dropped, and a newer run, if any, decides.

**Its steps, each recorded, versioned and replaceable (ADR 0039)**

1. **Describe (HyDE).** One text call, without the document, describes each position in one or two sentences and gives its category (ADR 0055). Its prompt says what the description is for: finding the account this position is booked to in this organization; it gets the organization's lines of business and main line of business (#445), the invoice's counterparty (sender of an incoming, recipient of an outgoing invoice), the direction and the other positions. Positions with the same description are described once.
2. **Embed.** One request embeds all descriptions (ADR 0054); text and vector are kept with the position.
3. **Find candidates.** A vector search in the organization's active chart returns ten accounts: the seven nearest of the position's category and direction, and the three nearest of the direction outside that category, so a wrong category still leaves the right account a chance. Fewer in the category leave more places to the others. Each candidate records where it came from. An account the organization marked as not used, or removed, is never a candidate; no fixed accounts are added.
4. **Learn.** An account a person chose themselves, by changing a proposal or entering it, for the same counterparty and a similar position (found by the positions' vectors) joins the candidates, marked as the earlier choice, under the same rule as step 3: never an account not used or removed. Checking an invoice without changing its accounts teaches nothing, so the model's own choices do not reinforce themselves. Settled on 2026-11-28 (#460): the same counterparty is the same VAT ID where both invoices print one, the same name written alike otherwise; a position is similar from a cosine similarity of 0.86 between the two descriptions, measured on the samples with the real model (above it nearly every pair is booked alike, below it positions booked apart come close); at most three such accounts join the ten, the most alike first, and one the search found too is marked as the earlier choice. The choice is told what an earlier choice means (prompt v2).
5. **Choose.** One call takes up to 30 positions with their candidates and the tax case of the invoice (ADR 0050) and returns for each the account, its confidence and the reason. More positions go in further calls of 30. **The account is one of the position's candidates or none** (ADR 0068, which replaced "an account outside the candidates is a doubt, never replaced by another"); a position without an account needs action.
6. **Booking key by rule.** The BU key follows from the tax case and the account: none on an automatic account (Automatikkonto), whose tax is in the account; otherwise the key of the tax case and rate. A person can change it in "Bearbeiten"; a key that contradicts the tax case is then a check, not a block (ADR 0050).
   **The keys are DATEV's current three-digit tax keys** (Steuerschlüssel-Tabelle 2027 for SKR 03 and SKR 04, Dok.-Nr. 0907055, unchanged from 2026), not the old two-digit BU keys the table lists as before (#462): input tax 401 (19 %) and 402 (7 %); output tax 101 and 102 on a self-billing credit note; a reverse charge (§ 13b) by where the sender is, 506/507 from another member state, 511/512 from outside the EU, and the general 501/502 from Germany, where only the kind of service (construction, cleaning, …) would tell, which a person then sets; an intra-community acquisition 701/702. No key where there is no input tax: a small business, an exemption, the margin scheme, a rate of 0. A position that prints no rate is taxed at the invoice's, when it has one only. The German rate a reverse charge or an acquisition does not print is taken as 19 %, and that, an unclear tax case, the general reverse-charge key, a key the rule cannot tell, or an automatic account on an invoice without input tax is a doubt of the position.
7. **Judge.** Each position's confidence is judged by the organization's thresholds (ADR 0041); no thresholds of its own.

**What a person does**

- The invoice window lists each position in one line: mark, description, account, booking key ("A" on an automatic account), net. Opened, it shows the details; "Warum?" shows the description, the reason and the candidates as numbers with their confidence, so a person sees what the model thought. "Bearbeiten" changes the position, its account and its booking key in one dialog; "Entfernen" asks first; "+" adds a position.
- An account a person chose stands and is what learning uses; a position changed without a chosen account gets a new proposal. Its booking key is then judged against the tax case alone: a key that does not fit is a check (#463).
- **No step of its own to confirm:** checking the invoice ("Als geprüft markieren", ADR 0046) takes its accounts as they are, and is possible once no position needs action: none doubtful, none being chosen or waiting for the reading's doubts, none missing once the assignment ended; so an invoice whose reading has doubts is checked once they are cleared, or with "Trotzdem fortsetzen" (#433). The organization is to set these conditions itself later (#492). This adds a condition to checking an invoice, and a doubtful account makes the invoice need action (#463).

## Consequences

- An invoice costs two text calls and one embedding request more, whatever its length up to 30 positions.
- The description, the candidates with their similarity, the choice and the reason of every position are kept with its account, so a wrong account can be traced to the description, the search or the choice.
- Learning needs no training: a person's earlier choices are found again by searching the positions' vectors.
