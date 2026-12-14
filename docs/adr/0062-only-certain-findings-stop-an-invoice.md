# 0062. Only certain findings stop an invoice

- Status: Accepted (unknown stored codes, the condition of the shorter list and the net amount of an invoice without tax amended by [0063](0063-stopping-findings-refined.md); the doubts `OUTSIDE_CANDIDATES` and `NOT_IN_CHART` removed by [0068](0068-the-model-chooses-among-the-candidates-only.md); in an e-invoice a required value counts as there when its XML holds it, by [0069](0069-e-invoices-are-read-from-their-xml.md))
- Date: 2026-11-29

## Context

ADR 0041 made every doubtful value make an invoice need action ("Aktion nötig"), and the average confidence below its threshold too. ADR 0056 holds the account assignment while the reading has a doubt, ADR 0061 lets a person continue an invoice despite doubts no correction clears, and the check waits for each position's account (#490), which also had to be free of doubt.

In use that stops too much: a value read with 65 %, an IBAN whose check digits the supplier printed wrong or an account chosen with 60 % may all be fine, yet each held the invoice, its accounts and its check. The product owner decided on 2026-11-29 (#506): only findings that are certain and need a person stop an invoice; every other doubt is information, still found, kept and shown, and stops nothing.

## Decision

This supersedes the gating of ADR 0041: which doubts make an invoice need action. Its two thresholds per organization, their defaults, the step that judges and the rule that a changed threshold counts for invoices judged afterwards stand.

- **Two classes of doubt.** A doubt *stops* when it is certain and needs a person: a value the law requires is missing, a value cannot be read as what it should be, amounts do not add up, or a position has no account it can be booked to. Every other doubt is *information*: it may be fine. The class of each code is kept in one place, `de.rechnum.invoice.Doubts`, which the judgement, the account assignment, the check and the API use; a code placed in neither class fails visibly, and a test holds every code the analysis names to one of them.
- **Only stopping doubts need action.** An invoice needs action while it has a stopping doubt no continuation confirmed. The thresholds only mark: a value below the minimum is `LOW_CONFIDENCE`, information, and the average below its threshold is shown and stops nothing.
- **A missing value the law requires stops** (`REQUIRED_MISSING`), a new check of the assessment, on the field where the value belongs. A value counts as there when it is printed, whether or not it can be read; one that cannot be read is a stopping doubt of its own.

  | § 14 (4) UStG | Field | Full invoice | Up to 250 € (§ 33 UStDV) |
  | --- | --- | --- | --- |
  | Nr. 1 supplier's full name and address | `sender.name`, `.street`, `.city`, and `.postcode` for an address in Germany | required | required |
  | Nr. 1 recipient's full name and address | `recipient.name`, `.street`, `.city`, and `.postcode` for an address in Germany | required | – |
  | Nr. 2 supplier's tax number or VAT id | `sender.taxNumber` or `sender.vatId` (either; both marked when neither is there) | required | – |
  | Nr. 3 invoice date | `identity.invoiceDate` | required | required |
  | Nr. 4 invoice number | `identity.invoiceNumber` | required | – |
  | Nr. 5 quantity and kind of the supply | `supply.description` or a position's description | required | required |
  | Nr. 6 date of the supply (Leistungsdatum) | `identity.deliveryDate`, the period | information only | – |
  | Nr. 7 net amount | `amounts.net` or a rate's net | required | – |
  | Nr. 8 tax rate, or a note why no tax is charged | a rate of `amounts.rates` or of a position, or a tax note | required | required |
  | Nr. 8 tax amount, or such a note | `amounts.tax` or a rate's tax, or a tax note | required | – |
  | § 33 Nr. 4 gross amount | `amounts.gross`, printed or computed from what is | – | required |

  - The shorter list applies to an invoice of at most 250 € gross whose amounts are in euros (or name no currency) and that is neither a reverse charge nor an intra-community supply (§ 33 sentence 3 UStDV). An invoice whose gross amount cannot be read, or in another currency, is held to the full list.
  - The postcode is required only of an address in Germany: abroad, name, street and city suffice, as not every country has postcodes (product owner, 2026-11-29). A party is abroad when its country, or else its VAT id, names another country than Germany; one the document places nowhere is taken as in Germany.
  - A note why no tax is charged is any of call B's tax notes but self-billing: reverse charge, intra-community supply, small business, exemption, margin scheme, travel services, triangular trade.
  - The quantity is not checked on its own: a service's extent stands in its words, and a lump sum names none; the kind of what was supplied is.
  - A missing Leistungsdatum stops nothing, as the product owner decided; the invoice still says when the service was provided, or that the document does not say.
  - A correction (Rechnungskorrektur) and a credit note (Gutschrift) are not held to these lists: a correction need only refer to the invoice it corrects (§ 31 (5) UStDV), a commercial credit note is no invoice, and a self-billing one names the organization as the supplier, whose tax number rechnum does not read. Whether a self-billing credit note is to be held to the list is a question for later.
  - An invoice without call B's values, such as one entered by hand without amounts, is asked only for call A's values.
  - The missing fields are kept with the invoice (`invoices.missing`) and named by the invoice detail (`missing`), as a field without a value has no row among the values.
- **Accounts are sought unless a stopping doubt is open** (refines ADR 0056): an invoice whose reading has only information gets its account assignment as one without doubt.
- **Only stopping doubts are continued** (refines ADR 0061): `openDoubts` holds the stopping doubts no continuation confirmed, the dialog lists those and "Trotzdem fortsetzen" is offered while there is one; information is not confirmed, as it holds nothing. A missing required value can be continued as any stopping doubt: the person confirms the document does not show it.
- **A position's account stops the check only for a stopping doubt** (refines #490): none (`NO_ACCOUNT`) or one the organization does not use (`NOT_IN_CHART`). An account chosen with little confidence, outside the candidates, or a booking key's hint is information.
- **The API says which doubts stop.** Each value, computed value and position's account names, beside its `doubts`, those that stop (`stops`); `openDoubts` and `missing` are stopping by definition. The frontend never decides it itself.

| Doubt | Found by | Class |
| --- | --- | --- |
| `REQUIRED_MISSING` | Assessment | stops |
| `NOT_A_DATE`, `IMPLAUSIBLE_DATE`, `PERIOD_ENDS_BEFORE_IT_STARTS` | Normalisation | stops |
| `NOT_AN_AMOUNT`, `AMBIGUOUS_AMOUNT`, `NOT_A_RATE`, `NOT_A_NUMBER`, `AMBIGUOUS_NUMBER` | Normalisation | stops |
| `AMBIGUOUS_CURRENCY`, `UNKNOWN_CURRENCY`, `NOT_DAYS` | Normalisation | stops |
| `PAGE_WITHOUT_TEXT` | Assessment | stops |
| `SEVERAL_CURRENCIES`, `RATE_AND_TAX_DO_NOT_FIT`, `RATES_DO_NOT_ADD_UP`, `NET_AND_TAX_ARE_NOT_GROSS`, `ADVANCES_DO_NOT_ADD_UP` | Checks of the amounts | stops |
| `POSITIONS_DO_NOT_ADD_UP`, `POSITIONS_CUT_OFF`, `POSITION_WITHOUT_AMOUNT`, `NEGATIVE_ON_AN_INVOICE` | Checks of the amounts and positions | stops |
| `NO_ACCOUNT`, `NOT_IN_CHART` | Accounts | stops |
| `LOW_CONFIDENCE` | Assessment, accounts | information |
| `NOT_ON_THE_DOCUMENT`, `AFTER_THE_DOCUMENT_ARRIVED` | Assessment | information |
| `NOT_A_VAT_ID`, `VAT_ID_CHECK_DIGIT`, `VAT_ID_OF_UNKNOWN_COUNTRY`, `NOT_A_TAX_NUMBER`, `UNKNOWN_COUNTRY` | Normalisation | information |
| `NOT_AN_IBAN`, `IBAN_CHECK_DIGITS`, `NOT_A_BIC`, `WORKING_DAYS` | Normalisation | information |
| `UNKNOWN_RATE`, `DUE_BEFORE_THE_INVOICE_DATE`, `DISCOUNT_AFTER_THE_DUE_DATE` | Checks of the amounts | information |
| `OUTSIDE_CANDIDATES` | Accounts | information |
| `KEY_AUTOMATIC_WITHOUT_INPUT_TAX`, `KEY_NOT_DERIVED`, `KEY_TAX_CASE_UNCLEAR`, `KEY_REVERSE_CHARGE_KIND`, `KEY_RATE_ASSUMED`, `KEY_SMALL_BUSINESS` (ADR 0066), `KEY_DOES_NOT_FIT` | Booking keys | information |

`NOT_IN_CHART` stops though the product owner did not name it: an account the organization does not use cannot be booked to, which is as certain as no account. `PAGE_WITHOUT_TEXT` stops as the product owner listed it: nothing shows the value is printed until such pages are read (#353).

## Consequences

- Fewer invoices reach a person, and those that do need one; the others are judged, get their accounts and can be checked, their information shown beside the values.
- An organization's thresholds no longer change which invoices need action, only what is marked; a stricter organization sees more marks, not more work held up.
- The invoices judged before are brought in line by a migration (V50): their open doubts keep only the stopping ones, one left with none is analysed and gets its account assignment queued. Whether a required value is missing is looked for when an invoice is next judged (a new run, a correction, a continuation), as a changed threshold counts from then on; an invoice judged before may so be analysed with a value missing until then.
- The frontend shows stopping doubts and information apart once the product owner agreed how on the design canvas (ADR 0033); until then it shows every doubt as before, and the API already says which stop.
