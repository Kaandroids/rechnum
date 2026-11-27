# 0057. rechnum's SKR 03 from DATEV's chart, in nine categories

- Status: Accepted
- Date: 2026-11-27

## Context

rechnum's standard SKR 03 version 1 (ADR 0055) came from AutoFin. Compared with DATEV's own chart on 2026-11-27 ("Kontenrahmen DATEV SKR 03", Art.-Nr. 11174, Stand Januar 2026, a free download from DATEV), it was wrong where it matters most: some 70 accounts had another account's name, among them the most used costs (4650 was "Reisekosten Arbeitnehmer" for DATEV's "Bewirtungskosten", 4920 "Abschreibungen auf Sachanlagen" for "Telefon", 4830 "Rechts- und Beratungskosten" for "Abschreibungen auf Sachanlagen"); 162 accounts no longer exist in 2026; 138 accounts were marked automatic or not against DATEV's marks (#471); names were cut at 40 characters, some in the middle of a word. Its examples sent the reader to other accounts by number, wrongly in places. And its three categories put the bank, VAT, equity and fixed assets together in "Bilanz und Sonstiges", which an account search then had to sort out among the candidates.

The product owner decided on 2026-11-27 (review page https://claude.ai/artifact/4PdKvgJyPJ3Wpp4QXiAPJm, version 4): rebuild the standard on DATEV's chart, describe each account only by itself, and categorise by the invoices an account is booked from.

## Decision

- **Numbers, names and automatic accounts are DATEV's**, as its chart of January 2026 lists them; an account is automatic where DATEV marks it AV or AM. rechnum may use DATEV's names (decided by the product owner, 2026-11-27). Accounts DATEV no longer lists are left out; of the accounts DATEV lists that version 1 lacked, those an invoice's position can be booked to are added (fixed assets, purchases, costs, revenues), class 9 is not.
- **Descriptions and examples are rechnum's**, written in German: AutoFin's where the number still means the same, reviewed and corrected, new ones elsewhere. **An account's texts say what it is and is not for, and never send to another account**; a test holds every shipped account to that.
- **Nine categories, each naming the directions and the kinds of invoice (as call A reads them) its accounts are candidates for:**

  | Category | Directions | Kinds |
  |---|---|---|
  | Ausgabe | incoming | Rechnung, Schlussrechnung, Quittung, Gutschrift |
  | Anlagevermögen | incoming | those, and Anzahlungs- and Abschlagsrechnung |
  | Einnahme | outgoing | Rechnung, Schlussrechnung, Quittung, Gutschrift |
  | Geleistete Anzahlungen | incoming | Anzahlungs-, Abschlagsrechnung |
  | Erhaltene Anzahlungen | outgoing | Anzahlungs-, Abschlagsrechnung |
  | Erhaltene Minderungen | incoming | Rechnungskorrektur |
  | Gewährte Minderungen | outgoing | Rechnungskorrektur |
  | Sonstige Vermögens- und Schuldposten | both | Rechnung, Schlussrechnung, Quittung, Gutschrift |
  | Kein Positionskonto | none | none |

  An invoice's positions are described and searched only in the categories of its direction and kind; a document of another kind (a person took it as an invoice) counts as a Rechnung. A Gutschrift is what call A reads as one: a self-billing credit note (§ 14 Abs. 2 UStG), written by the customer, so a Gutschrift the organization receives is its sale and goes out, while every other invoice is incoming until rechnum knows its direction (#443). A credit note that reduces or cancels an invoice is a Rechnungskorrektur. Every kind in each direction has a category, which the application checks as it starts.
- **Kein Positionskonto holds what is booked by rules or by other entries, never proposed for a position:** bank and cash, debtors and creditors, VAT, cash discounts (taken when a payment is matched), depreciation (by the yearly depreciation, except the low-value assets written off at once from the invoice), payroll (from the payroll's journal, except what comes by invoice, such as the Berufsgenossenschaft), taxes on income, interest and dividends, equity, provisions, stock and closing entries. Double-entry bookkeeping and matching the bank's transactions come later and set these counter accounts by rules.
- **Every organization books with a chart:** rechnum's SKR 03 until it chooses another standard or one of its copies (decided by the product owner on 2026-11-27, replacing "none until one is chosen" of ADR 0055). Every recorded invoice is assigned accounts; there is no state without a chart. Changing the chart leaves the invoices assigned before as they are; it counts for later analyses.
- **A correction** is proposed the account of the invoice it corrects first, once rechnum links the two (an issue of its own), otherwise the Minderungen of its direction.
- **A copy's changes** of a standard account's category follow the standard's new category; its changes of a number whose account is another one in DATEV's chart go, as they described that other account; an own account of "Bilanz und Sonstiges" becomes "Sonstige Vermögens- und Schuldposten". These migrations ran before rechnum held any organization's data, so they write no change log; a later version of the standard that changes copies records its changes like a person's (ADR 0051).

## Consequences

- The accounts proposed carry DATEV's numbers and names, so a booking exported to DATEV lands on the account meant.
- Some 460 of 1,101 accounts are candidates for any position at all, and an advance payment or a correction is searched in a few dozen: a search finds the right account among fewer wrong ones.
- The booking key can rely on which accounts are automatic.
- A new DATEV chart each year is a new version of the standard, compared with DATEV's list the same way.
