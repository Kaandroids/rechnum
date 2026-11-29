# 0061. Continuing despite doubts no correction clears

- Status: Accepted (only stopping doubts are continued since [0062](0062-only-certain-findings-stop-an-invoice.md))
- Date: 2026-11-29

## Context

An invoice whose reading has a doubt needs action (ADR 0041), gets no account assignment (ADR 0056) and cannot be checked until each position has an account (#490). A person clears a doubt by correcting the value; the invoice is judged again by code and, without doubts, its accounts are sought (ADR 0045, ADR 0056). Some doubts no correction clears:

- the supplier's own mistake printed on the document, such as net and tax that do not make the gross total, or an IBAN whose check digits are wrong;
- a value read right but with too little confidence: a correction to the same value changes nothing and is not saved.

Such an invoice stays "Aktion nötig" for good: no accounts, no check. #433 decided that a person may then continue: they confirm they compared the values with the document, the confirmation is recorded with their name, and the second pipeline starts. The product owner chose, from the prototype, one confirmation for the whole invoice, in a dialog that lists the open doubts (design "Trotzdem fortsetzen", option B).

## Decision

- **"Trotzdem fortsetzen" for an invoice that needs action because of its reading.** A member who may correct values (`EDIT_DOCUMENTS`) confirms in a dialog that lists every open doubt: "Ich habe diese Angaben mit dem Beleg verglichen. Sie stehen so auf dem Beleg." A note in their own words is optional. Not for a checked invoice, and not for one without a reading doubt. The doubts open are those the judgement finds, as a correction judges the invoice, that make its reading need action and that no continuation confirmed: a computed value's, or a list's as a whole such as the advances, as much as a value's. The invoice names them (`openDoubts`); the dialog lists exactly these, and "Trotzdem fortsetzen" is offered while there is one.
- **What it covers: the doubts as they stood, for the values the person saw.** Each continuation keeps who continued, when, the note and the doubts confirmed: field, reason and the value as the assessment judged it (as data where it can be read so, else as printed, a computed one's too; none for a list as a whole). While the doubts the invoice is judged to have are among those confirmed, for the value each still has, it counts as having none for its status and for its accounts: the status becomes "Zu prüfen", and the account assignment starts as after a correction (ADR 0056). A correction or a new analysis afterwards is judged again as always; a doubt that was not confirmed, such as a new one a correction brought, or the same failing check of a value since changed, needs action again, and the invoice waits for its accounts until it is cleared or confirmed in turn.
- **Kept beside each other.** A later continuation does not replace an earlier one: continuations are a history, as the changes of values are, written once and going with the invoice. The doubts confirmed are those of all of them; the invoice shows the latest, with its note.
- **The doubts stay visible.** The invoice says "Fortgesetzt trotz {n} Hinweisen" with name, time and note above them; the doubts keep their marks. Nothing is read again and the model is not asked again.
- **Recorded.** The continuation is an audit entry (`invoice.continued`) naming the confirmed doubts by field and reason, the values proven by the invoice's hash only; each note is kept with the invoice and goes with its document, the log keeps only its salted hash (ADR 0042), as for a correction's own reason.
- **No taking back.** A continuation is not withdrawn on its own; a correction or a new analysis judges the invoice again, as above.
- **What may be missing at the check** stays as decided for #490 until the organization sets it itself (#492): a continued invoice is checked once its positions have their accounts.

## Consequences

- An invoice no longer stays stuck on a doubt no one can clear, and the person who let it through is named.
- One confirmation covers every open doubt; a person who wants to look at each one does so in the window before continuing. A doubt confirmed per value is not offered.
- The judgement now reads one input that is not an output of an earlier step, the confirmed doubts, as it reads the thresholds (ADR 0041); the assessment records what it was judged by and every doubt it found, with its value. A run's end reads the confirmed doubts again once it holds the invoice, so a continuation made while the run was under way is not undone.
