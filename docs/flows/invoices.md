# Invoices

An invoice is what a document became once the analysis read it as one (ADR 0039): it belongs to its document, holds each value as printed and as data with the evidence for it, and is analysed or needs action: only for a doubt that stops it, every other doubt is information (ADR 0041, 0062). A run of the analysis creates one, or a person enters it by hand for a document the analysis cannot read (ADR 0049); a person can correct its values (ADR 0045), continue it despite doubts no correction clears (ADR 0061) and check it (ADR 0046).

## Reading

| Step | Who | Endpoint |
|---|---|---|
| List a view of the invoices (all, action needed), newest first by their documents' arrival, paged | Every member (`VIEW_DOCUMENTS`) | `GET /api/organizations/current/invoices?view=…` |
| Search a view for the sender or the number, and filter it by tax case, payment (open: all not paid; due within 7 days; overdue; paid) and currency (euro; other or unread) (#429); the term and the filters travel in the body (ADR 0036) | Same | `POST …/invoices/search` |
| Count the invoices of each view; with a search and filters, how many match in each; in the view shown, how many each filter's options would find with the other filters as they are, and what is found comes to, gross, per currency | Same | `GET …/invoices/counts`, `POST …/invoices/search/counts` |
| Read one invoice with every value, its evidence and which of its doubts stop it (`stops`, below), the values the law requires that the document does not show (`missing`, below), each field's latest change by a person, who continued it despite its doubts and which they confirmed (`continued`, below), where its account assignment stands (`accountAssignment`, below) and the account chosen for each position (`accounts`, below) | Same | `GET …/invoices/{id}` |

An invoice whose document is in the trash is not read.

Each value, computed value and position's account names, beside its doubts, those that stop the invoice (`stops`); the others are information, shown and stopping nothing (ADR 0062, which lists every doubt with its class). A doubt stops when it is certain and needs a person: a value the law requires is missing (`REQUIRED_MISSING`), a value cannot be read, amounts do not add up, a position has no account it can be booked to. A value below the organization's minimum, a value not found on the document, check digits and formats, dates that may have their reasons and an account's proposal are information; so is the average below its threshold. `missing` names the fields of the values § 14 (4) UStG requires that the document does not show, or for an invoice of at most 250 € gross the shorter list of § 33 UStDV; a missing date of the supply stops nothing, and a correction and a credit note are not held to the lists (ADR 0062).

The lists read the documents' arrival, trash and file name through the view the document module publishes (`document_standing`, ADR 0044), and where each invoice's account assignment stands through the view the analysis module publishes (`account_assignment_standing`: the status of its last run that was not cancelled, ADR 0044, #491).

Where an invoice's account assignment stands (ADR 0053, 0056), from its last run that was not cancelled, or why it has none:

| `accountAssignment` | When |
|---|---|
| `RUNNING` | its last run is queued or under way ("Wird kontiert") |
| `DONE` | its last run is done |
| `FAILED` | its last run failed after its attempts |
| `WAITING` | no run, and the invoice is not checked and needs action: a person clears the reading's stopping doubts, or confirms them by continuing it, first (#433, ADR 0061, 0062) |
| `NONE` | no run otherwise, as for an invoice checked before its assignment ran |

Each position's account (`accounts`, ADR 0053) is listed with its place, the model's confidence, its reason in German, its doubts, and for "Warum?" how the analysis described the position (`description`) and the accounts it chose among, the nearest first, each with its similarity to the description in percent and whether a person chose it for a similar position of the same counterparty before (`candidates`, `earlier`, ADR 0053), while the position says what it said when the account was chosen: a position corrected since has none until a new run chooses again. `chosenByPerson` marks an account a person chose (below); its confidence and reason stay the analysis's of its own proposal.

An account with a doubt that stops it, `NO_ACCOUNT` or `NOT_IN_CHART`, or a stored code placed in neither class, which stops and is logged (ADR 0063), makes the invoice need action (`status` `ACTION_NEEDED`, also in the list and its view), and the invoice is checked only once nothing holds it: no stopping doubt of its reading is open, neither corrected nor continued past (#531, whether or not its accounts were chosen before it arose), and no position's account needs a person: none with such a doubt, none being chosen or waiting for the reading's doubts to be cleared (#433), none missing once the assignment ended (else 422). Decided on 2026-11-28, and on 2026-11-29 that the other doubts of an account are information (ADR 0062); the organization is to set these conditions itself later (#492). In the list, as in the window, only an account that still belongs to its position as the invoice now has it counts (`current`): one kept for what a position said before, or for a position removed, does not; a position the finished or failed assignment left without an account makes the invoice need action there too, while one still under way does not (#491).

| Doubt | When |
|---|---|
| `NO_ACCOUNT` | none of the position's candidates fits |
| `OUTSIDE_CANDIDATES` | the account is none of the position's candidates |
| `NOT_IN_CHART` | the organization has no such account, or does not use it |
| `LOW_CONFIDENCE` | the confidence is below the organization's minimum as it stood when the account was chosen; the confidences of accounts do not enter the invoice's average |
| `KEY_TAX_CASE_UNCLEAR` | the invoice's tax case is unclear, so no booking key is set |
| `KEY_REVERSE_CHARGE_KIND` | a reverse charge from a sender in Germany, or one nothing tells the place of: the general key 501/502, as only the kind of service, or the place, tells which |
| `KEY_RATE_ASSUMED` | a reverse charge or acquisition whose German rate is not on the invoice (it prints none, or 0 %): taken as 19 % |
| `KEY_NOT_DERIVED` | no rate on the position nor a single one on the invoice, or a rate the rule has no key for, such as 16 %: none set |
| `KEY_AUTOMATIC_WITHOUT_INPUT_TAX` | an automatic account, which claims input tax itself, on an invoice without any (a small business, an exemption, the margin scheme) |
| `KEY_SMALL_BUSINESS` | the organization is a small business (§ 19 UStG), which charges no VAT and deducts no input tax: on its purchases and its self-billing credit notes, an automatic account or any key; on a reverse charge or an acquisition, whose tax it owes without deducting it and which no three-digit key says alone, always, for a person to settle (ADR 0066) |
| `KEY_DOES_NOT_FIT` | a person's booking key does not fit the tax case: not input tax (4xx) on a regular invoice, output tax (1xx) on a self-billing credit note, a § 13b key (5xx) on a reverse charge or an acquisition's (7xx) on one; any key where there is no input tax or on an automatic account; none on a regular invoice but at 0 %. On a small business's invoice `KEY_SMALL_BUSINESS` judges instead, and none fits whatever the rate, unless the tax case is unclear. A check, never a refusal (ADR 0050) |

Each account also has its booking key (`bookingKey`), DATEV's three-digit tax key, such as 401 for input tax at 19 %; none on an automatic account, where there is no input tax, or on an invoice to a small business (ADR 0053, 0066).

### Choosing a position's account

A member who may edit documents (`EDIT_DOCUMENTS`) chooses a position's account and booking key in the invoice window's "Bearbeiten" (ADR 0053): `PUT …/invoices/{id}/positions/{place}/account` with the account's number and the key, or none, and why, as for a change of values (a reason; the person's own words with `OTHER` only, else 400). At most 600 changes an hour per member (429), as for values.

```mermaid
sequenceDiagram
    actor Person as Accountant, admin or owner
    participant Invoice as Invoice module
    participant Analysis as Analysis module
    participant DB as PostgreSQL
    Person->>Invoice: PUT /api/organizations/current/invoices/{id}/positions/{place}/account<br/>(the account's number, the booking key or none,<br/>a reason, the person's own words for OTHER)
    Invoice->>Invoice: permission EDIT_DOCUMENTS, else 403<br/>four digits and three, own words with OTHER only, else 400<br/>at most 600 changes an hour per member, else 429
    Invoice->>DB: lock the invoice, if its document is not in the trash (else 404)<br/>and it is not checked (else 409)
    Invoice->>DB: the position as it says now (else 404)
    Invoice->>Analysis: an account of the chart in use, not marked unused? (UsableAccounts)
    Analysis-->>Invoice: it, and whether it is automatic (else 422)
    Invoice->>Invoice: the key against the tax case:<br/>KEY_DOES_NOT_FIT where it does not fit, a check, not a refusal
    Invoice->>DB: the position's account, key and doubts, by the person (chosen_by),<br/>for the position as it says now,<br/>audit entry invoice.account_chosen<br/>(accounts, keys and confidences before and after,<br/>the person's reason and the hash of their own words,<br/>not the analysis's reasons)
    Invoice-->>Person: 200 with the invoice as it now is
    Note over Analysis,DB: an assignment's run that ends meanwhile waits for the lock,<br/>then leaves the person's account as it is,<br/>and gives it its description and candidates where it has none, for learning (#460)
```

- The account is one of the chart in use the organization does not mark as unused (else 422); the position is one the invoice has now (else 404); a checked invoice keeps its accounts (409).
- It stands: no later assignment overwrites it while the position says the same, and it is what learning uses (#460). Once a person changes the position, it was for what the position said, and a new proposal takes its place.
- Only the key is judged then (`KEY_DOES_NOT_FIT` above, and `KEY_AUTOMATIC_WITHOUT_INPUT_TAX` for an automatic account), and again whenever the invoice is, as its tax case, kind or rates may change; the account is the person's, not the model's guess.
- Chosen for a position the analysis proposed for as it said before, the person's account comes without that proposal's confidence, reason, description and candidates: they were for another text. The run the change started gives it its own description and candidates once it ends, which learning compares it by; confidence and reason stay empty.
- Audit entry `invoice.account_chosen`, with each position's account, key and confidence before and after, the person who chose and the reason they gave (their own words only as a salted hash, ADR 0045), never the analysis's reasons or descriptions, which may repeat what a position says.

The sum is gross, so credits and corrections, negative, are taken off; amounts whose currency could not be read, such as "$", are summed apart, never added to euro. A computed value, such as a gross amount a rule found, counts as one read (ADR 0050).

### Payment

How the payment of an invoice stands follows from its dates on the day in Germany (Europe/Berlin), so it moves as days pass (#429):

```mermaid
stateDiagram-v2
    [*] --> Open
    Open --> Soon: the due date, or a cash discount still to take,\nis within 7 days
    Soon --> Overdue: the due date has passed
    Open --> Overdue: the due date has passed
    Open --> Paid: the invoice says it is paid or collected
    Soon --> Paid: the invoice says it is paid or collected
    Overdue --> Paid: the invoice says it is paid or collected
    note right of Open
        A refund (a negative gross) stays open:
        it is waited for, never late.
    end note
```

## Correcting values

```mermaid
sequenceDiagram
    actor Person as Accountant, admin or owner
    participant Invoice as Invoice module
    participant Analysis as Analysis module
    participant DB as PostgreSQL
    Person->>Invoice: PATCH /api/organizations/current/invoices/{id}/values<br/>(new texts by field, a reason, the person's own words for OTHER)
    Invoice->>Invoice: permission EDIT_DOCUMENTS, else 403<br/>own words with OTHER only, else 400
    Invoice->>DB: lock the invoice, if its document is not in the trash (else 404)<br/>and it is not checked (else 409)
    Invoice->>Analysis: the VAT rates that change now: a number in percent, any rate, else 400 (#526);<br/>one saved before as free text stops nothing (InvoiceJudge.requireRates)
    Invoice->>DB: a row in invoice_value_changes per value that changes:<br/>field, text before and after, reason, author
    Invoice->>Analysis: judge the invoice with every correction (InvoiceJudge)
    Analysis->>DB: the outputs read, locate and assess of the document's last judged run,<br/>or, if no run judged it, an empty reading with the organization's thresholds<br/>and the day the document arrived (ADR 0049),<br/>and the doubts people confirmed by continuing the invoice (ADR 0061)
    Analysis->>Analysis: each correction replaces call A's, call B's or call C's text of its field<br/>(a position by its place in call C's list: added at the next one,<br/>removed with every part not on the document, ADR 0052)<br/>(a choice such as the payment method: one of its options, else 400),<br/>with confidence 100 and no place to look for,<br/>normalise and assess again: computed values, the tax case<br/>and the checks follow, without the model (ADR 0050)<br/>(a field neither call reads, the gate decided by,<br/>a computed value or the tax case: 400),<br/>a doubt confirmed for the value it still has counts as none
    Analysis-->>Invoice: the invoice as judged
    Invoice->>DB: status, judgement, values and their hash rewritten,<br/>audit entry invoice.values_changed (author, fields, reason,<br/>hash of the own words, invoice before and after, no values)
    Invoice->>Analysis: the invoice changed (InvoiceChanged)
    Analysis->>DB: account assignment (ADR 0056): an invoice with a stopping doubt no one confirmed stops a run under way,<br/>one without gets a new run when its kind, positions,<br/>counterparty, tax case, where its sender is, the chart in use,<br/>the lines of business or being a small business are others<br/>than its last run's, stopping one under way
    Invoice-->>Person: 200 with the invoice as it now is
```

- A value given as it already stands is no change: with none, nothing is written and no audit entry is made.
- A position is corrected part by part (`positions[3].quantity`) and keeps its place in call C's list; its sum is checked against the invoice's amounts again (ADR 0052). A position corrected no longer shows the account chosen for it; the new run gives it one (ADR 0053).
- An empty text says the value is not on the document. A corrected value counts as certain; what the normalisation and the date checks find still applies, so a VAT id with a wrong check digit stays doubtful whoever typed it, as information. A value emptied as not on the document is missing again if the law requires it.
- A correction is judged by the thresholds its run was judged by, not by ones the organization set later in its settings (#386); an invoice entered by hand, which no run judged, by the organization's thresholds as they are.
- A person's change wins: every later run of the document applies the corrections to its own reading before it records the invoice (see [Analysis](analysis.md)).
- A change of the kind of invoice, a position, the counterparty, the tax case or where its sender is (which sets a reverse charge's booking key), or any change once the chart in use, the lines of business or being a small business changed since its last assignment (#538), or one that clears the reading's last stopping doubt no one confirmed, starts the account assignment of the invoice; a change that brings a stopping doubt no one confirmed stops a run under way (see [Account assignment](account-assignment.md)).
- The history goes with the invoice and so with its document (GDPR Art. 17); the audit entry keeps hashes only (ADR 0042). The reason is optional until an organization can require it (#386).

## Continuing despite doubts

Some stopping doubts no correction clears: the supplier's own mistake printed on the document, such as a sum that does not add up, or a value the law requires that the document does not show. A person may then continue the invoice (ADR 0061). Only stopping doubts are offered and confirmed: information holds nothing back (ADR 0062).

```mermaid
sequenceDiagram
    actor Person as Accountant, admin or owner
    participant Invoice as Invoice module
    participant Analysis as Analysis module
    participant DB as PostgreSQL
    Person->>Invoice: POST /api/organizations/current/invoices/{id}/continue<br/>(an optional note)
    Invoice->>Invoice: permission EDIT_DOCUMENTS, else 403<br/>a note of at most 500 characters, else 400, a blank one is none<br/>at most 600 changes an hour per member, else 429
    Invoice->>DB: lock the invoice, if its document is not in the trash (else 404)<br/>and it is not checked (else 409)
    Invoice->>Analysis: judge the invoice with every correction (InvoiceJudge)
    Analysis-->>Invoice: its open doubts: those that stop it (ADR 0062)<br/>and that no continuation confirmed for their value,<br/>a computed value's, a list's as a whole or a missing value's too
    Invoice->>Invoice: at least one open doubt, else 422
    Invoice->>DB: a row in invoice_continuations: who, when, the note<br/>and each open doubt (field, reason and the value it is about),<br/>beside the earlier continuations
    Invoice->>Analysis: judge the invoice again (InvoiceJudge)
    Analysis->>DB: the confirmed doubts of every continuation, read afresh from the invoice,<br/>while the thresholds stay the run's
    Analysis-->>Invoice: the invoice as judged: no stopping doubt but confirmed ones,<br/>so analysed ("Zu prüfen"),<br/>the doubts staying on the values
    Invoice->>DB: status rewritten,<br/>audit entry invoice.continued (author, the confirmed doubts,<br/>hash of the note, invoice before and after, no values)
    Invoice->>Analysis: the invoice changed (InvoiceChanged)
    Analysis->>DB: its account assignment is queued, as after a correction (ADR 0056)
    Invoice-->>Person: 200 with the invoice as it now is
```

- The invoice counts as having no stopping doubt while each it is judged to have is among those confirmed, for the value it still has; its average confidence holds no invoice (ADR 0062). A correction or a new analysis judges it again as always: a doubt not confirmed, such as a new one a correction brought, or a confirmed one whose value changed, needs action again, a run under way is stopped, and the invoice waits for its accounts until the doubt is cleared or confirmed by continuing it again. Each continuation is kept beside the earlier ones, and what they confirmed counts as much; the invoice shows the latest.
- The invoice names its open doubts (`openDoubts`): exactly what continuing it now confirms, only stopping ones, empty once it is checked or none is open. "Trotzdem analysieren" is offered while there is one (named "Trotzdem fortsetzen" until #532), beside "Als geprüft markieren", each button with a word above its action that says what holds the invoice, such as "Aktion nötig", or that nothing does ("Bereit").
- Nothing is read again and the model is not asked. There is no taking back.
- The note goes with the invoice and so with its document (GDPR Art. 17); the audit entry keeps its hash with the invoice's salt only (ADR 0042).
- What may be missing at the check stays as decided for #490: a continued invoice is checked once its positions have their accounts.

## Entering by hand

```mermaid
sequenceDiagram
    actor Person as Accountant, admin or owner
    participant Invoice as Invoice module
    participant Document as Document module
    participant Analysis as Analysis module
    participant DB as PostgreSQL
    Person->>Invoice: POST /api/organizations/current/invoices<br/>(the document, the values by field)
    Invoice->>Invoice: permission EDIT_DOCUMENTS, else 403<br/>at most 600 changes an hour per member, else 429
    Invoice->>Document: hold the document (else 404),<br/>not in the trash and not in doubt as a copy (else 409)
    Invoice->>Analysis: may it be entered by hand?<br/>its last run failed, cannot be analysed, or stopped it as several documents,<br/>none queued or under way (else 409)
    Invoice->>DB: no invoice of the document yet (else 409)
    Invoice->>Invoice: every field one an invoice has (else 400)
    Invoice->>Analysis: the VAT rates given: a number in percent, any rate, else 400 (#526)
    Invoice->>Invoice: the number, the date and the sender's name given (else 400)
    Invoice->>Analysis: judge the values as corrections of an empty reading<br/>of call A and call B (InvoiceJudge)<br/>(a choice such as the payment method: one of its options, else 400)
    Analysis-->>Invoice: the invoice as judged, by the organization's thresholds<br/>and the day the document arrived: amounts entered<br/>are checked as read ones, so a sum that does not add up needs action,<br/>as does a value the law requires that is not entered
    Invoice->>DB: no invoice of the organization with the same sender,<br/>number and date (else 422, ADR 0047)
    Invoice->>DB: the invoice and its values,<br/>audit entry invoice.created (the person, entered by hand, no values),<br/>a row in invoice_value_changes per value, with its author
    Invoice->>Document: no longer asks for action
    Invoice->>Analysis: the invoice changed (InvoiceChanged)
    Analysis->>DB: once the invoice has no stopping doubt,<br/>its account assignment is queued (ADR 0056)
    Invoice-->>Person: 201 with the invoice
```

- Typed values count as certain and have no place on the document; the rules still apply, so a day that does not exist needs a look (ADR 0049).
- The values are the invoice's history: a later run of the document, after a retry, applies them over its own reading, and the invoice is changed afterwards as any other.

## Checking

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Open: the analysis records the invoice,<br/>or a person enters it by hand
    Open --> Checked: POST …/invoices/{id}/check<br/>once no stopping doubt is open and no position's account needs action (else 422),<br/>audit entry invoice.checked
    Checked --> Open: DELETE …/invoices/{id}/check<br/>audit entry invoice.check_withdrawn,<br/>its account assignment starts if due
    Open --> [*]: its document is discarded and deleted
```

- Members who may edit documents (`EDIT_DOCUMENTS`) check an invoice and take the check back; neither asks for a reason. Checking twice, or taking back a check that is not there, answers 409.
- A checked invoice is read-only: a change of its values answers 409. Its document can neither be put in the trash nor deleted (409); the document as listed says so (`invoiceChecked`), and the screens offer neither.
- The document module reads the check through the view the invoice module publishes (`invoice_standing`). Checking holds the document first, as a discard does, so a discard at the same moment either waits and then sees the check, or comes first and the check finds the document in the trash (404).
- A checked invoice no longer counts as needing action; its status stays what the analysis judged.
- The release, a later milestone, builds on the check: only a checked invoice is released, and a released one is no longer taken back (ADR 0034).
