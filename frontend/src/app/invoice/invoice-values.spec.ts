import { InvoiceDetail, InvoiceValue, ValueChange } from '../api';
import { changeNote, doubtText, editFields, fieldName, valueGroups } from './invoice-values';
import { stopsOf } from './testing';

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
  details: Partial<InvoiceValue> = {},
): InvoiceValue => ({
  field,
  printed,
  value: printed,
  confidence: 95,
  doubts: [],
  ...details,
  stops: details.stops ?? stopsOf(details.doubts ?? []),
});

function rows(detail: InvoiceDetail) {
  return new Map(
    valueGroups(detail, 'en').flatMap((group) => group.rows.map((row) => [row.key, row])),
  );
}

describe('valueGroups', () => {
  // A file the gate let through as several documents, by a person's decision later on, says so.
  it('says when the file holds several documents', () => {
    const shown = rows(
      invoice([read('document.severalDocuments', '', { value: 'true', printed: undefined })]),
    );

    expect(shown.get('several')?.value).toBe('No');
  });

  // An answer without a value determined nothing: never shown as an empty kind or as a "Yes".
  it('shows what the analysis did not determine as not on the document', () => {
    const shown = rows(
      invoice([
        read('document.kind', '', { value: undefined, printed: undefined }),
        read('document.severalDocuments', '', { value: undefined, printed: undefined }),
      ]),
    );

    expect(shown.get('kind')?.value).toBeNull();
    expect(shown.get('several')?.value).toBeNull();
  });

  it('shows the values a document only sometimes has, and only when it has them', () => {
    const shown = rows(
      invoice([
        read('identity.correctedInvoiceNumber', 'RE-2026-11-4711'),
        read('identity.serviceDateNote', 'Leistungsdatum entspricht Rechnungsdatum'),
        read('recipient.country', 'Österreich'),
      ]),
    );

    expect(shown.get('correctedInvoiceNumber')?.value).toBe('RE-2026-11-4711');
    expect(shown.get('serviceDateNote')?.value).toBe('Leistungsdatum entspricht Rechnungsdatum');
    expect(shown.get('recipientCountry')?.value).toBe('Österreich');
    expect(rows(invoice([])).has('recipientCountry')).toBe(false);
  });

  // A value read from parts takes the lowest confidence of them, and every reason of each.
  it('joins a value printed in parts, with the least confidence and all reasons', () => {
    const shown = rows(
      invoice([
        read('sender.postcode', '20095', { confidence: 90, doubts: ['NOT_A_NUMBER'] }),
        read('sender.city', 'Hambrug', { confidence: 60, doubts: ['LOW_CONFIDENCE'] }),
      ]),
    );

    expect(shown.get('senderPlace')).toEqual(
      expect.objectContaining({
        value: '20095 Hambrug',
        confidence: 60,
        doubts: ['This is not a number rechnum can read.'],
        // Below the minimum is information, shown by the confidence (ADR 0062).
        notes: [],
        unsure: true,
        found: false,
      }),
    );
  });

  // The backend says which doubts stop (ADR 0062): the others are information, counted apart.
  it('tells what stops from what is for information, as the backend names them', () => {
    const shown = rows(
      invoice([
        read('sender.vatId', 'DE811111114', { doubts: ['LOW_CONFIDENCE', 'VAT_ID_CHECK_DIGIT'] }),
        read('identity.invoiceDate', '31.02.2026', { doubts: ['NOT_A_DATE'] }),
      ]),
    );

    expect(shown.get('senderVatId')).toMatchObject({
      doubts: [],
      notes: ['The check digit of this VAT ID does not fit: please compare it with the document.'],
      unsure: true,
    });
    expect(shown.get('invoiceDate')).toMatchObject({
      doubts: ['This is not a valid date.'],
      notes: [],
      unsure: false,
    });
    // Whatever the code, the backend decides: a doubt it names among the stops stops.
    expect(
      rows(
        invoice([
          read('sender.vatId', 'DE1', { doubts: ['NOT_A_VAT_ID'], stops: ['NOT_A_VAT_ID'] }),
        ]),
      ).get('senderVatId')!.doubts,
    ).toEqual(['A VAT ID is not built like this.']);
  });

  // § 14 UStG (ADR 0062): a value the law requires that the document does not show, at its row.
  it('marks where a value the law requires is missing, also for a rate without a row', () => {
    const shown = rows(
      invoice([read('identity.invoiceNumber', 'RE-1')], {
        missing: ['recipient.name', 'recipient.postcode', 'amounts.rates[0].rate'],
      }),
    );

    expect(shown.get('recipientName')).toMatchObject({
      value: null,
      missing: { what: 'Missing on the document', why: 'Required by § 14 UStG', listed: true },
      doubts: [],
    });
    expect(shown.get('recipientPlace')!.missing?.why).toBe('Required by § 14 UStG');
    expect(shown.get('rate')).toMatchObject({
      label: 'VAT rate',
      missing: { why: 'Required by § 14 UStG' },
      doubts: [],
    });
    expect(shown.get('recipientStreet')).toMatchObject({ missing: null, doubts: [] });
    expect(rows(invoice([])).has('rate')).toBe(false);
  });

  it('says by which rule the service date was found', () => {
    const service = (rule: string) =>
      rows(invoice([], { service: { date: '2026-11-16', rule } })).get('service')?.derived;

    expect(service('DELIVERY_DATE')).toBe('derived: from the delivery date');
    expect(service('NOTE_SAYS_INVOICE_DATE')).toBe(
      'derived: the document says the invoice date is the service date',
    );
    expect(service('LATER_RULE')).toBe('derived');
    expect(rows(invoice([])).get('service')?.value).toBeNull();
  });

  it('counts in each group the values to check', () => {
    const groups = valueGroups(
      invoice([
        read('sender.vatId', 'DE811111114', { doubts: ['VAT_ID_CHECK_DIGIT'] }),
        read('sender.taxNumber', '12/34', { doubts: ['NOT_A_TAX_NUMBER'] }),
        read('recipient.name', 'Muster GmbH', { doubts: ['PAGE_WITHOUT_TEXT'] }),
      ]),
      'en',
    );

    expect(groups.map((group) => group.doubts)).toEqual([0, 0, 0, 1, 0, 0, 0]);
    expect(groups.map((group) => group.notes)).toEqual([0, 0, 2, 0, 0, 0, 0]);
  });
});

describe('the places of values', () => {
  const PLACE = { page: 1, x: 0.1, y: 0.2, width: 0.3, height: 0.01 };
  const LATER = { page: 2, x: 0.4, y: 0.5, width: 0.2, height: 0.01 };

  it('takes where a value stands, and says why one has no place', () => {
    const shown = rows(
      invoice([
        read('identity.invoiceNumber', 'RE-1', { place: PLACE }),
        read('identity.orderNumber', 'B-7'),
        read('identity.customerNumber', 'K-1', { doubts: ['PAGE_WITHOUT_TEXT'] }),
      ]),
    );

    expect(shown.get('invoiceNumber')?.places).toEqual([PLACE]);
    expect(shown.get('invoiceNumber')?.placeless).toBeNull();
    expect(shown.get('orderNumber')?.placeless).toBe(
      'The analysis did not find this value on the document.',
    );
    expect(shown.get('customerNumber')?.placeless).toBe(
      'The page is a picture: rechnum cannot show the place on it yet.',
    );
    expect(shown.get('deliveryDate')?.placeless).toBe('This value is not printed on the document.');
  });

  it('shows a derived value where what it came from stands', () => {
    const shown = rows(
      invoice(
        [
          read('identity.servicePeriodStart', '02.11.2026', { place: PLACE }),
          read('identity.servicePeriodEnd', '13.11.2026', { place: LATER }),
        ],
        { service: { from: '2026-11-02', to: '2026-11-13', rule: 'PERIOD' } },
      ),
    );

    expect(shown.get('service')?.places).toEqual([PLACE, LATER]);
  });

  it('shows a period of one day as that day', () => {
    const shown = rows(
      invoice([read('identity.servicePeriodStart', '17.11.2026', { place: PLACE })], {
        service: { from: '2026-11-17', to: '2026-11-17', rule: 'PERIOD' },
      }),
    );

    expect(shown.get('service')?.value).toBe('Nov 17, 2026');
  });

  // Marked as one stretch, not as two boxes that touch.
  it('joins the pieces of a value side by side on a line, and keeps apart those that are not', () => {
    const postcode = { page: 1, x: 0.1, y: 0.3, width: 0.05, height: 0.01 };
    const city = { page: 1, x: 0.16, y: 0.301, width: 0.08, height: 0.01 };
    const shown = rows(
      invoice([
        read('sender.postcode', '20095', { place: postcode }),
        read('sender.city', 'Hamburg', { place: city }),
        read('identity.servicePeriodStart', '02.11.2026', { place: PLACE }),
        read('identity.servicePeriodEnd', '13.11.2026', { place: LATER }),
      ]),
    );

    const [place] = shown.get('senderPlace')!.places;
    expect(shown.get('senderPlace')?.places.length).toBe(1);
    expect(place.x).toBe(0.1);
    expect(place.width).toBeCloseTo(0.14);
    expect(place.height).toBeCloseTo(0.011);
    expect(shown.get('servicePeriod')?.places).toEqual([PLACE, LATER]);
  });

  it('says a derived value has no place as the value it came from does', () => {
    const shown = rows(
      invoice([read('identity.deliveryDate', '04.11.2026', { doubts: ['PAGE_WITHOUT_TEXT'] })], {
        service: { date: '2026-11-04', rule: 'DELIVERY_DATE' },
      }),
    );

    expect(shown.get('service')?.placeless).toBe(
      'The page is a picture: rechnum cannot show the place on it yet.',
    );
  });
});

describe('doubtText', () => {
  it('says each reason in words, and something for one the app does not know yet', () => {
    const detail = invoice([]);
    const say = (code: string) => doubtText(code, detail, 'en');

    expect(
      [
        'NOT_ON_THE_DOCUMENT',
        'PAGE_WITHOUT_TEXT',
        'NOT_A_DATE',
        'IMPLAUSIBLE_DATE',
        'PERIOD_ENDS_BEFORE_IT_STARTS',
        'NOT_A_VAT_ID',
        'VAT_ID_OF_UNKNOWN_COUNTRY',
        'NOT_A_TAX_NUMBER',
        'UNKNOWN_COUNTRY',
      ].map(say),
    ).toEqual([
      'This value is not on the document as read: please compare it with the document.',
      'The page is a picture, such as a scan: rechnum cannot find the place on it yet.',
      'This is not a valid date.',
      'The year was probably misread or mistyped.',
      'The period ends before it starts.',
      'A VAT ID is not built like this.',
      'rechnum cannot check VAT IDs of this country yet.',
      'A German tax number is not built like this.',
      'rechnum does not know this country by this name.',
    ]);
    expect(say('A_NEW_REASON')).toBe('Please check this value.');
  });

  // Of a position's account and booking key (ADR 0053, #463).
  it('says why an account or its key is to be checked', () => {
    const say = (code: string) => doubtText(code, invoice([]), 'en');

    expect(
      [
        'NO_ACCOUNT',
        'KEY_TAX_CASE_UNCLEAR',
        'KEY_REVERSE_CHARGE_KIND',
        'KEY_RATE_ASSUMED',
        'KEY_NOT_DERIVED',
        'KEY_AUTOMATIC_WITHOUT_INPUT_TAX',
        'KEY_SMALL_BUSINESS',
        'KEY_DOES_NOT_FIT',
      ].map(say),
    ).toEqual([
      'No proposed account fits: please choose one.',
      'The tax case is unclear, so no booking key is set.',
      'Reverse charge from a sender in Germany: the general key is set; please choose the kind of service.',
      'The invoice prints no German rate: the key assumes 19 %.',
      'No booking key follows from the rate: please choose one.',
      'An automatic account claims input tax, which this invoice does not have.',
      'Your company is a small business (§ 19 UStG) and deducts no input tax: please check the booking key and the account.',
      'The booking key does not fit the tax case of the invoice.',
    ]);
  });
});

describe('editing values (#352)', () => {
  const change = (field: string, details: Partial<ValueChange> = {}): ValueChange => ({
    field,
    changedBy: { firstName: 'Anna', lastName: 'Neumann' },
    changedAt: '2026-11-24T10:00:00Z',
    enteredByHand: false,
    ...details,
  });
  const group = (detail: InvoiceDetail, key: string) =>
    valueGroups(detail, 'en').find((each) => each.key === key)!;

  it('gives each field of a group on its own, with its text, and none of the document', () => {
    const detail = invoice([
      read('sender.postcode', '20095', {
        place: { page: 1, x: 0.1, y: 0.1, width: 0.1, height: 0.01 },
      }),
      read('sender.city', 'Hamburg'),
    ]);

    const fields = editFields(group(detail, 'sender'), detail);

    expect(fields.map((field) => `${field.label}=${field.text}`)).toEqual([
      'Name=',
      'Street=',
      'Postcode=20095',
      'City=Hamburg',
      'Country=',
      'VAT ID=',
      'Tax number=',
    ]);
    expect(fields.find((field) => field.field === 'sender.postcode')?.places.length).toBe(1);
    expect(editFields(group(detail, 'document'), detail)).toEqual([]);
  });

  it('shows a changed value as no guess of the model', () => {
    const detail = invoice([read('identity.invoiceNumber', 'RE-1')], {
      changes: [change('identity.invoiceNumber')],
    });

    const number = group(detail, 'identity').rows.find((row) => row.key === 'invoiceNumber')!;
    expect(number.changed).toBe(true);
    expect(number.confidence).toBeNull();
  });

  it('says who changed the group last and why', () => {
    const detail = invoice([], {
      changes: [
        change('sender.name', { reason: 'WRONGLY_READ', changedAt: '2026-11-24T09:00:00Z' }),
        change('sender.city', {
          reason: 'OTHER',
          reasonText: 'Mit Frau Weber geklärt',
          changedAt: '2026-11-24T11:00:00Z',
        }),
      ],
    });

    expect(changeNote(group(detail, 'sender'), detail)).toBe(
      'Changed by hand by Anna Neumann · Reason: Mit Frau Weber geklärt',
    );
    expect(changeNote(group(detail, 'recipient'), detail)).toBeNull();
  });

  it('says a value a person typed has no place on the document', () => {
    const detail = invoice([read('identity.invoiceNumber', 'RE-1')], {
      changes: [change('identity.invoiceNumber')],
    });

    expect(
      group(detail, 'identity').rows.find((row) => row.key === 'invoiceNumber')?.placeless,
    ).toBe('Typed by a person: the value has no place on the document.');
  });

  // The API leaves out a fraction of a second that is zero: compared as times, not as text.
  it('takes the latest change by its time', () => {
    const detail = invoice([], {
      changes: [
        change('sender.name', { reason: 'WRONGLY_READ', changedAt: '2026-11-24T10:00:05Z' }),
        change('sender.city', { reason: 'INCOMPLETELY_READ', changedAt: '2026-11-24T10:00:05.5Z' }),
      ],
    });

    expect(changeNote(group(detail, 'sender'), detail)).toBe(
      'Changed by hand by Anna Neumann · Reason: Incompletely read',
    );
  });

  // As the documents name people: none for an account that no longer exists (ADR 0024).
  it('names no one for a deleted account, and says when there was no reason', () => {
    const detail = invoice([], { changes: [change('sender.name', { changedBy: {} })] });

    expect(changeNote(group(detail, 'sender'), detail)).toBe(
      'Changed by hand by a deleted account · without a reason',
    );
  });

  // ADR 0049: entered, not changed without a reason; a later change is a change again.
  it('says a person entered the values the analysis could not read', () => {
    const entered = invoice([], {
      changes: [change('sender.name', { enteredByHand: true })],
    });
    expect(changeNote(group(entered, 'sender'), entered)).toBe('Entered by hand by Anna Neumann');

    const changed = invoice([], {
      changes: [
        change('sender.name', { enteredByHand: true }),
        change('sender.city', { changedAt: '2026-11-25T10:00:00Z', reason: 'WRONGLY_READ' }),
      ],
    });
    expect(changeNote(group(changed, 'sender'), changed)).toBe(
      'Changed by hand by Anna Neumann · Reason: Wrongly read',
    );
  });
});

// Where only the field is known, as in the audit log: named as the window names it.
describe('fieldName', () => {
  it('names a value by its group and row, and a position part by the position', () => {
    expect(fieldName('identity.invoiceNumber', 'en-US')).toBe('Identity · Invoice number');
    expect(fieldName('sender.city', 'en-US')).toBe('Sender · Postcode and city');
    expect(fieldName('positions[0].unitPrice', 'en-US')).toBe('Position 1 · Unit price');
    expect(fieldName('example.future', 'en-US')).toBe('example.future');
  });

  // The audit log names fields as it draws: the window's groups are laid out once per field.
  it('builds the name of a field once', () => {
    expect(fieldName('recipient.name', 'en-US')).toBe('Recipient · Name');
    const localize = vi.spyOn(
      globalThis as unknown as { $localize: typeof $localize },
      '$localize',
    );
    try {
      expect(fieldName('recipient.name', 'en-US')).toBe('Recipient · Name');
      expect(localize).not.toHaveBeenCalled();
    } finally {
      localize.mockRestore();
    }
  });
});
