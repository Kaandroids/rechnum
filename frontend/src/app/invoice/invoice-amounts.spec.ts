import { ComputedValue, InvoiceDetail, InvoiceValue } from '../api';
import { doubtText, editFields, valueGroups } from './invoice-values';
import { stopsOf } from './testing';

const PLACE = { page: 1, x: 0.1, y: 0.2, width: 0.3, height: 0.01 };

function invoice(values: InvoiceValue[], details: Partial<InvoiceDetail> = {}): InvoiceDetail {
  return {
    id: 'inv-1',
    documentId: 'doc-1',
    fileName: 'rechnung.pdf',
    arrivedAt: '2026-11-18T09:12:00Z',
    status: 'ANALYSED',
    averageConfidence: 97,
    averageThreshold: 85,
    minimumThreshold: 70,
    values,
    changes: [],
    computed: [],
    accountAssignment: 'NONE',
    accounts: [],
    openDoubts: [],
    missing: [],
    enteredByHand: false,
    ...details,
  };
}

const read = (
  field: string,
  printed: string,
  value: string = printed,
  details: Partial<InvoiceValue> = {},
): InvoiceValue => ({
  field,
  printed,
  value,
  confidence: 95,
  doubts: [],
  place: { ...PLACE, y: field.length / 100 },
  ...details,
  stops: details.stops ?? stopsOf(details.doubts ?? []),
});

const computed = (
  field: string,
  value: string,
  rule: string,
  from: string[],
  doubts: string[] = [],
): ComputedValue => ({ field, value, rule, from, doubts, stops: stopsOf(doubts) });

const ONE_RATE = [
  read('amounts.currency', '€', 'EUR'),
  read('amounts.rates[0].rate', '19 %', '19'),
  read('amounts.rates[0].net', '1.242,90 €', '1242.90'),
  read('amounts.rates[0].tax', '236,15 €', '236.15'),
  read('amounts.net', '1.242,90 €', '1242.90'),
  read('amounts.tax', '236,15 €', '236.15'),
  read('amounts.gross', '1.479,05 €', '1479.05'),
];

function rows(detail: InvoiceDetail, locale = 'en') {
  return new Map(
    valueGroups(detail, locale).flatMap((group) => group.rows.map((row) => [row.key, row])),
  );
}

function group(detail: InvoiceDetail, key: string) {
  return valueGroups(detail, 'en').find((each) => each.key === key)!;
}

describe('the amounts', () => {
  // One rate: its tax is the row of the VAT, named with its rate; no row per rate.
  it('show one rate as net, its VAT and gross', () => {
    const amounts = group(invoice(ONE_RATE), 'amounts');

    expect(amounts.rows.map((row) => `${row.label}: ${row.value}`)).toEqual([
      'Net total: 1.242,90 €',
      'VAT 19 %: 236,15 €',
      'Gross total: 1.479,05 €',
      // As data, not as the sign printed.
      'Currency: EUR',
    ]);
  });

  // Several: a row per rate first (§ 14 Abs. 4 Nr. 7-8 UStG asks the net amount and the tax per rate).
  it('show a row per rate first where there are several', () => {
    const amounts = group(
      invoice([
        read('amounts.rates[0].rate', '7 %', '7'),
        read('amounts.rates[0].net', '260,00 €', '260.00'),
        read('amounts.rates[0].tax', '18,20 €', '18.20', { confidence: 90 }),
        read('amounts.rates[1].rate', '19 %', '19'),
        read('amounts.rates[1].net', '146,40 €', '146.40'),
        read('amounts.rates[1].tax', '27,82 €', '27.82'),
        read('amounts.net', '406,40 €', '406.40'),
        read('amounts.gross', '452,42 €', '452.42'),
      ]),
      'amounts',
    );

    expect(amounts.rows.slice(0, 2).map((row) => `${row.label}: ${row.value}`)).toEqual([
      'Net at 7 %: 260,00 € · VAT 18,20 €',
      'Net at 19 %: 146,40 € · VAT 27,82 €',
    ]);
    expect(amounts.rows[0].confidence).toBe(90);
    // A rate not read is named by its place.
    const unread = group(
      invoice([
        read('amounts.rates[0].net', '10,00 €', '10.00'),
        read('amounts.rates[1].net', '20,00 €', '20.00'),
      ]),
      'amounts',
    );
    expect(unread.rows[0].label).toBe('Net at rate 1');
    expect(amounts.rows[0].places).toHaveLength(2);
    expect(amounts.rows[2].label).toBe('Net total');
    // No total of the VAT printed: none to show.
    expect(amounts.rows[3]).toMatchObject({ label: 'VAT', value: null });
  });

  // Computed, not read: "=" with how, and the places of what it comes from.
  it('show a value a rule computed with how, at the places it comes from', () => {
    const detail = invoice(
      [
        ...ONE_RATE,
        read('payment.discountRate', '2 %', '2'),
        read('payment.discountDate', '28.11.2026', '2026-11-28'),
      ],
      {
        computed: [
          computed('payment.discountAmount', '29.58', 'DISCOUNT_OF_TOTAL', [
            'payment.discountRate',
            'amounts.gross',
          ]),
        ],
      },
    );

    const discount = rows(detail).get('discountAmount')!;
    expect(discount).toMatchObject({
      label: 'Cash discount amount',
      value: '€29.58',
      computed: true,
      confidence: null,
      derived: 'computed: 2 % of 1.479,05 €',
      fields: [],
    });
    expect(discount.places).toHaveLength(2);
    // In German with the no-break space before the sign, as the browser writes it.
    expect(rows(detail, 'de').get('discountAmount')!.value).toBe('29,58\u00a0€');
    expect(rows(detail).get('discountDate')!.value).toBe('28.11.2026');
  });

  it('say in words why a computed value is to be checked, and how each rule computed', () => {
    const detail = invoice([read('amounts.gross', '119,00 €', '119.00')], {
      computed: [
        computed('amounts.tax', '19.00', 'TAX_IN_GROSS', ['amounts.gross'], ['UNKNOWN_RATE']),
        computed('payment.dueDate', '2026-12-18', 'DAYS_FROM_INVOICE_DATE', ['payment.dueDays']),
      ],
    });

    const tax = rows(detail).get('tax')!;
    expect(tax.derived).toBe('computed: the VAT contained in the gross amount');
    // In words, as a read value's; information, as the backend says (ADR 0062).
    expect(tax.notes).toEqual([
      'German VAT has no such rate: please compare it with the document.',
    ]);
    expect(tax.doubts).toEqual([]);
    expect(rows(detail).get('due')!).toMatchObject({
      value: 'Dec 18, 2026',
      derived: 'computed: the days printed, counted from the invoice date',
      // Its source has no place: says so.
      placeless: 'Computed from values that have no place on the document.',
    });
  });

  // A negative invoice, as a corrective one: the money comes back.
  it('call the due date of a negative invoice the refund date', () => {
    const due = rows(
      invoice([
        read('amounts.gross', '-76,16 €', '-76.16'),
        read('payment.dueDate', '08.12.2026', '2026-12-08'),
      ]),
    ).get('due')!;

    expect(due.label).toBe('Refund by');
    const refund = invoice([read('amounts.gross', '-76,16 €', '-76.16')]);
    expect(editFields(group(refund, 'payment'), refund)[0].label).toBe('Refund by');
    expect(due.derived).toBe('The amount is negative: you get money back.');
  });

  it('show advance payments and the amount payable where printed', () => {
    const detail = invoice([
      read('amounts.gross', '21.420,00 €', '21420.00'),
      read('amounts.advances[0].gross', '9.520,00 €', '9520.00'),
      read('amounts.payable', '11.900,00 €', '11900.00'),
    ]);

    expect(rows(detail).get('advance0')).toMatchObject({
      label: 'Advance payment 1',
      value: '9.520,00 €',
      fields: ['amounts.advances[0].gross'],
    });
    expect(rows(detail).get('payable')!.value).toBe('11.900,00 €');
  });
});

describe('the doubts behind a row', () => {
  // A rate's own percentage is not a row: its doubt is said, and its change marked, where it is named.
  it("say a rate's doubt and change at the row that names it", () => {
    const one = invoice(
      [
        read('amounts.rates[0].rate', '16 %', '16', { doubts: ['UNKNOWN_RATE'] }),
        read('amounts.rates[0].tax', '16,00 €', '16.00'),
        read('amounts.tax', '16,00 €', '16.00'),
      ],
      {
        changes: [
          {
            field: 'amounts.rates[0].rate',
            changedBy: { firstName: 'Anna', lastName: 'Neumann' },
            changedAt: '2026-11-24T10:00:00Z',
            enteredByHand: false,
          },
        ],
      },
    );
    const tax = rows(one).get('tax')!;
    expect(tax.notes).toEqual([
      'German VAT has no such rate: please compare it with the document.',
    ]);
    expect(tax.changed).toBe(true);
    expect(group(one, 'amounts').notes).toBe(1);
    expect(group(one, 'amounts').doubts).toBe(0);

    const several = invoice([
      read('amounts.rates[0].rate', '16 %', '16', { doubts: ['UNKNOWN_RATE'] }),
      read('amounts.rates[0].net', '100,00 €', '100.00'),
      read('amounts.rates[1].rate', '7 %', '7'),
      read('amounts.rates[1].net', '50,00 €', '50.00'),
    ]);
    expect(rows(several).get('rate0')!.notes).toHaveLength(1);
  });

  // "neunzehn" read, not readable as a rate: named as printed, never "0 %", and not a rate taxed at.
  it('name a rate not readable as printed, and leave it out of the tax case', () => {
    const detail = invoice(
      [
        read('amounts.rates[0].rate', 'neunzehn', '', { value: undefined, doubts: ['NOT_A_RATE'] }),
        read('amounts.rates[0].tax', '19,00 €', '19.00'),
      ],
      {
        taxCase: {
          taxCase: 'REGULAR',
          reasons: [{ reason: 'TAX_SHOWN', field: 'amounts.rates[0].tax' }],
        },
      },
    );
    expect(rows(detail).get('tax')!.label).toBe('VAT neunzehn');
    expect(rows(detail).get('case')!.value).toBe('Regular taxation');
  });

  // "10 Werktage": no due date to compute, and the reason said at the due date.
  it('say the doubt of days printed at their date', () => {
    const due = rows(
      invoice([
        read('payment.dueDays', '10 Werktage', '', { value: undefined, doubts: ['WORKING_DAYS'] }),
      ]),
    ).get('due')!;
    expect(due.value).toBeNull();
    expect(due.notes).toEqual([
      'The days are working days: rechnum does not count them into a date.',
    ]);
  });

  // No currency read: the amount alone, never one guessed.
  it('show a computed amount without a currency read as the number alone', () => {
    const detail = invoice([], {
      computed: [computed('amounts.tax', '19.00', 'TAX_IN_GROSS', ['amounts.gross'])],
    });
    expect(rows(detail).get('tax')!.value).toBe('19.00');
  });

  // The value a reason names, only: "where the sender is, is not said" marks no sender value.
  it('mark only the values the reasons name', () => {
    const detail = invoice(
      [read('sender.name', 'Kaiser'), read('sender.street', 'Spitalerstraße 12')],
      {
        taxCase: { taxCase: 'UNCLEAR', reasons: [{ reason: 'SENDER_UNKNOWN', field: 'sender' }] },
      },
    );
    expect(rows(detail).get('case')!.places).toEqual([]);
  });

  // Refunded by the total, read or computed: the row and its form field say the same.
  it('call the due date of a computed negative total the refund date, in the form too', () => {
    const detail = invoice([read('payment.dueDate', '08.12.2026', '2026-12-08')], {
      computed: [computed('amounts.gross', '-76.16', 'GROSS_LESS_TAX', ['amounts.net'])],
    });
    expect(rows(detail).get('due')!.label).toBe('Refund by');
    expect(editFields(group(detail, 'payment'), detail)[0].label).toBe('Refund by');
  });
});

describe('the payment', () => {
  // A choice as the option the analysis chose, not as the text it rests on.
  it('shows the payment method as chosen, and among what', () => {
    const detail = invoice([
      read('payment.method', 'auf das unten genannte Konto', 'TRANSFER'),
      read('payment.paid', 'Bezahlt mit Karte', 'PAID'),
      read('payment.iban', 'DE89 3704 0044 0532 0130 00', 'DE89370400440532013000', {
        doubts: ['IBAN_CHECK_DIGITS'],
      }),
    ]);

    expect(rows(detail).get('method')).toMatchObject({
      value: 'Transfer',
      derived: 'chosen from: Transfer, Direct debit, Card, Cash, PayPal, Other',
    });
    expect(rows(detail).get('paid')!.value).toBe('paid');
    expect(rows(detail).get('iban')!.notes).toEqual([
      'The check digits of this IBAN do not fit: please compare it with the document before you pay.',
    ]);
    // No cash discount on the invoice: no rows for it.
    expect(rows(detail).has('discountRate')).toBe(false);
  });
});

describe('the tax', () => {
  it('shows the tax case as a hint with its reasons, at their places', () => {
    const detail = invoice(
      [
        read('taxNotes.reverseCharge', 'Steuerschuldnerschaft des Leistungsempfängers'),
        read('amounts.gross', '410,00 €', '410.00'),
        read('sender.vatId', 'NL812345678B01'),
      ],
      {
        taxCase: {
          taxCase: 'REVERSE_CHARGE',
          reasons: [
            { reason: 'NOTE', field: 'taxNotes.reverseCharge', note: 'reverseCharge' },
            { reason: 'NO_TAX_SHOWN', field: 'amounts.tax' },
            { reason: 'SENDER_IN_THE_EU', field: 'sender.vatId', country: 'NL' },
          ],
        },
      },
    );

    const hint = rows(detail).get('case')!;
    expect(hint.value).toBe('Notes on reverse charge (§ 13b)');
    expect(hint.derived).toBe(
      'because: note “Steuerschuldnerschaft des Leistungsempfängers” · no VAT shown · sender in Netherlands, in the EU.\n' +
        'Only a hint from the document: the booking key is set later by the account assignment.',
    );
    // Not changed by hand: the booking key, set later, is.
    expect(hint.fields).toEqual([]);
    expect(hint.places).toHaveLength(2);
    // By its own name, so several notes are told apart.
    expect(rows(detail).get('note-taxNotes.reverseCharge')).toMatchObject({
      label: 'Note on reverse charge',
      value: 'Steuerschuldnerschaft des Leistungsempfängers',
    });
  });

  it('names the rates of a regular invoice, and says when nothing tells', () => {
    const regular = invoice(ONE_RATE, {
      taxCase: {
        taxCase: 'REGULAR',
        reasons: [
          { reason: 'TAX_SHOWN', field: 'amounts.rates[0].tax' },
          { reason: 'SENDER_IN_GERMANY', field: 'sender.vatId', country: 'DE' },
        ],
      },
    });
    expect(rows(regular).get('case')!.value).toBe('Regular taxation, 19 %');
    const two = invoice(
      [read('amounts.rates[0].rate', '7 %', '7'), read('amounts.rates[1].rate', '19 %', '19')],
      { taxCase: regular.taxCase },
    );
    // Joined in the user's language.
    expect(rows(two, 'de').get('case')!.value).toBe('Regular taxation, 7 % und 19 %');

    // Before call B, or entered by hand without amounts: no hint, no note.
    const none = rows(invoice([]));
    expect(none.get('case')).toMatchObject({ value: null, derived: null });
    expect(none.get('note')!.value).toBeNull();
  });
});

describe('editing the amounts, the payment and the tax', () => {
  it('offers the three rates of German VAT, the totals, and what is not computed', () => {
    const fields = editFields(group(invoice(ONE_RATE), 'amounts'), invoice(ONE_RATE));

    expect(fields.map((field) => field.label)).toEqual([
      'Rate 1: VAT rate',
      'Rate 1: net amount',
      'Rate 1: VAT',
      'Rate 2: VAT rate',
      'Rate 2: net amount',
      'Rate 2: VAT',
      'Rate 3: VAT rate',
      'Rate 3: net amount',
      'Rate 3: VAT',
      'Net total',
      'VAT total',
      'Gross total',
      'Amount payable',
      'Currency',
    ]);
    // An amount as a number, its currency beside it; as printed for the hint (#527).
    expect(fields[1]).toMatchObject({
      field: 'amounts.rates[0].net',
      text: '1.242,90',
      amount: true,
      printed: '1.242,90 €',
    });
    expect(fields[1].places).toHaveLength(1);
    // The currency a choice of its own, given as its code, the euro first.
    const currency = fields.at(-1)!;
    expect(currency.currency).toBe(true);
    expect(currency.options![0]).toEqual({ value: 'EUR', label: 'EUR · Euro' });
  });

  // Where the document printed no currency of its own, the analysis took it from the total's sign:
  // that is the one shown, and none known is said, not the euro shown as chosen (#527).
  it('offers the currency taken from the total, or none where none is known', () => {
    const fromTotal = invoice(ONE_RATE.filter((each) => each.field !== 'amounts.currency'));
    const computed = {
      ...fromTotal,
      computed: [
        ...(fromTotal.computed ?? []),
        {
          field: 'amounts.currency',
          value: 'EUR',
          rule: 'CURRENCY_OF_THE_TOTAL',
          from: ['amounts.gross'],
          doubts: [],
          stops: [],
        },
      ],
    } as typeof fromTotal;
    const taken = editFields(group(computed, 'amounts'), computed).at(-1)!;
    expect([taken.text, taken.printed, taken.options![0].value]).toEqual(['EUR', undefined, 'EUR']);

    const none = editFields(group(fromTotal, 'amounts'), fromTotal).at(-1)!;
    expect(none.text).toBe('');
    expect(none.options![0]).toEqual({ value: '', label: 'not on the document' });
  });

  it('offers the payment method and whether paid as choices, given as their option', () => {
    const detail = invoice([read('payment.method', 'Konto', 'TRANSFER')]);
    const fields = editFields(group(detail, 'payment'), detail);
    const method = fields.find((field) => field.field === 'payment.method')!;

    expect(method.text).toBe('TRANSFER');
    expect(method.options!.map((option) => option.label)).toEqual([
      'not on the document',
      'Transfer',
      'Direct debit',
      'Card',
      'Cash',
      'PayPal',
      'Other',
    ]);
    // Whether paid stands at open when nothing says, as the backend takes it; nothing else to pick.
    const paid = fields.find((field) => field.field === 'payment.paid')!;
    expect(paid.text).toBe('OPEN');
    expect(paid.options!.map((option) => option.value)).toEqual(['PAID', 'COLLECTED', 'OPEN']);
    expect(fields.map((field) => field.field)).toContain('payment.dueDays');
    expect(fields.find((field) => field.field === 'payment.iban')!.options).toBeUndefined();
  });

  // The tax case follows the notes: only they are typed.
  it('offers the tax notes, not the tax case', () => {
    const detail = invoice([]);
    const fields = editFields(group(detail, 'tax'), detail);

    expect(fields).toHaveLength(8);
    expect(fields[0]).toMatchObject({
      field: 'taxNotes.reverseCharge',
      label: 'Note on reverse charge',
    });
  });
});

describe("call B's doubts", () => {
  it.each([
    ['NET_AND_TAX_ARE_NOT_GROSS', 'Net total and VAT do not add up'],
    ['RATES_DO_NOT_ADD_UP', 'The rates do not add up'],
    ['RATE_AND_TAX_DO_NOT_FIT', 'The VAT does not fit the rate'],
    ['ADVANCES_DO_NOT_ADD_UP', 'less the advance payments'],
    ['SEVERAL_CURRENCIES', 'more than one currency'],
    ['NEGATIVE_ON_AN_INVOICE', 'The totals are negative'],
    ['UNKNOWN_RATE', 'German VAT has no such rate'],
    ['DUE_BEFORE_THE_INVOICE_DATE', 'due before its own date'],
    ['DISCOUNT_AFTER_THE_DUE_DATE', 'runs past the due date'],
    ['NOT_AN_AMOUNT', 'not an amount'],
    ['AMBIGUOUS_AMOUNT', 'read in two ways'],
    ['NOT_A_RATE', 'not a rate'],
    ['AMBIGUOUS_CURRENCY', 'more than one currency: please'],
    ['UNKNOWN_CURRENCY', 'does not know this currency'],
    ['NOT_DAYS', 'not a number of days'],
    ['WORKING_DAYS', 'working days'],
    ['NOT_AN_IBAN', 'An IBAN is not built'],
    ['IBAN_CHECK_DIGITS', 'check digits of this IBAN'],
    ['NOT_A_BIC', 'A BIC is not built'],
  ])('says %s in words', (code, words) => {
    expect(doubtText(code, invoice([]), 'en')).toContain(words);
  });
});
