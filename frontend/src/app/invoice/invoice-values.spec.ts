import { InvoiceDetail, InvoiceValue } from '../api';
import { doubtText, valueGroups } from './invoice-values';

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
        read('sender.postcode', '20095', { confidence: 90 }),
        read('sender.city', 'Hambrug', { confidence: 60, doubts: ['LOW_CONFIDENCE'] }),
      ]),
    );

    expect(shown.get('senderPlace')).toEqual(
      expect.objectContaining({
        value: '20095 Hambrug',
        confidence: 60,
        doubts: ['The analysis is not sure enough here: your organization asks for at least 70 %.'],
        found: false,
      }),
    );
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
      ]),
      'en',
    );

    expect(groups.map((group) => group.doubts)).toEqual([0, 0, 2, 0]);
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
});
