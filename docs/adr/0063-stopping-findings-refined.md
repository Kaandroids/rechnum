# 0063. Stopping findings refined: unknown codes, the shorter list and an invoice without tax

- Status: Accepted
- Date: 2026-11-29

## Context

ADR 0062 split the doubts into those that stop an invoice and information, and made a value § 14 (4) UStG or § 33 UStDV requires stop where it is missing. Its review found four places where the decision as written stops too much or too little:

- A stored doubt placed in neither class, such as a code since renamed, "fails visibly": every read of that invoice failed, so no one could open it to see what was wrong.
- An invoice of at most 250 € was held to the full list whenever its gross amount or currency had a stopping doubt. A scanned receipt (`PAGE_WITHOUT_TEXT`) or a sum that does not add up (`NET_AND_TAX_ARE_NOT_GROSS`, `POSITIONS_DO_NOT_ADD_UP`, `NEGATIVE_ON_AN_INVOICE` …) put a 49 € receipt on the full list, with recipient, invoice number and tax number marked missing although § 33 UStDV does not ask for them; those findings stop the invoice already, on their own.
- An invoice without tax prints one total, which is its Entgelt (§ 14 (4) Nr. 7 UStG); the net amount was required beside it.
- The codes of an account's doubts were named as strings in several places.

## Decision

This amends ADR 0062; the rest of it stands.

- **A stored code placed in neither class stops and is logged**, once per code and process, instead of failing the read: a person looks at the invoice rather than no one being able to open it. A test still holds every code the analysis and the accounts name to one class, both ways (no class holds a code no one names), so an unknown code appears only if a rename forgets the rows stored with the old name.
- **Only an unreadable total disqualifies the shorter list.** An invoice of at most 250 € keeps the shorter list unless its gross amount or currency itself cannot be read: `NOT_AN_AMOUNT`, `AMBIGUOUS_AMOUNT`, `NOT_A_NUMBER`, `AMBIGUOUS_NUMBER`, `AMBIGUOUS_CURRENCY`, `UNKNOWN_CURRENCY` or `SEVERAL_CURRENCIES`, then its amount is unknown. Information (a total read with little confidence, or not found on the document) and every other finding (a page without text, sums that do not add up) leave the total as read; they stop the invoice as findings of their own. The set is named once, at `RequiredValues`.
- **The total is the net amount where no tax is charged at all**: when a note says why no tax is charged and no rate or tax amount other than zero is printed, of the invoice, of a rate or of a position, the gross amount printed stands for the net amount (Nr. 7). An invoice that charges tax beside such a note, such as a position at 19 % next to an exempt one, still needs its net amount; a rate or tax that cannot be read counts as charging some.
- **The doubts of a position's account and booking key are one enum**, `de.rechnum.invoice.AccountDoubt`, which the account assignment, the booking keys and the classes in `Doubts` name them by. The classes themselves stay inside the invoice module; other modules ask whether a doubt stops (`Doubts.stops`, `Doubts.stopping`).

## Consequences

- A renamed code no longer locks invoices out; the log says which code to place or migrate.
- A small receipt with a finding of its own asks only for that finding and the shorter list's values.
- An invoice without tax that prints only its total is not marked as missing its net amount; one that mixes taxed and exempt positions is.
