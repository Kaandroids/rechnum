import { ComputedValue, InvoiceDetail, InvoiceValue } from '../api';
import { nextPosition, positionsGroup } from './invoice-positions';
import { stopsOf } from './testing';

const PLACE = { page: 1, x: 0.1, y: 0.4, width: 0.5, height: 0.01 };

function value(field: string, printed: string, details: Partial<InvoiceValue> = {}): InvoiceValue {
  return {
    field,
    printed,
    value: printed,
    confidence: 95,
    doubts: [],
    place: PLACE,
    ...details,
    stops: details.stops ?? stopsOf(details.doubts ?? []),
  };
}

function invoice(values: InvoiceValue[], computed: ComputedValue[] = []): InvoiceDetail {
  return {
    id: 'inv-1',
    documentId: 'doc-1',
    fileName: 'r.pdf',
    arrivedAt: '2026-11-18T09:12:00Z',
    status: 'ANALYSED',
    averageConfidence: 97,
    averageThreshold: 85,
    minimumThreshold: 70,
    changes: [],
    computed,
    accountAssignment: 'NONE',
    accounts: [],
    openDoubts: [],
    missing: [],
    enteredByHand: false,
    values: [value('amounts.currency', '€', { value: 'EUR' }), ...values],
  } as InvoiceDetail;
}

const say = (codes: string[]) => codes.map((code) => `said ${code}`);

describe('positionsGroup', () => {
  it('is none for an invoice without positions', () => {
    expect(positionsGroup(invoice([]), 'de', say)).toBeNull();
  });

  // A line without a description is named by its number; one without an amount says so.
  it('names a line by its number, and leaves an amount out that is neither printed nor computed', () => {
    const group = positionsGroup(
      invoice([
        value('positions[0].quantity', '2', { place: undefined }),
        value('positions[0].unit', 'Std.', { place: undefined }),
      ]),
      'de',
      say,
    )!;

    const line = group.rows[0];
    expect(line.label).toBe('Position 1');
    expect(line.value).toBeNull();
    expect(line.derived).toBe('2 Std.');
    expect(line.found).toBe(false);
    expect(line.places).toEqual([]);
    expect(line.placeless).toBe('The analysis did not find this line on the document.');
  });

  it('says a discount and a price without a quantity', () => {
    const group = positionsGroup(
      invoice([
        value('positions[0].description', 'Montage'),
        value('positions[0].unitPrice', '80,00 €'),
        value('positions[0].discount', '10 %'),
      ]),
      'de',
      say,
    )!;

    expect(group.rows[0].derived).toBe('80,00 € · discount 10 %');
  });

  // As the amounts show it: a currency computed from the total; a picture of a page says so; a rule that
  // took off a discount says that too, and a doubt of the amount it computed shows.
  it('takes what the amounts show and says how an amount was computed', () => {
    const group = positionsGroup(
      invoice(
        [
          value('positions[0].description', 'Monitor', {
            place: undefined,
            doubts: ['PAGE_WITHOUT_TEXT'],
          }),
          value('positions[0].quantity', '3', { place: undefined }),
          value('positions[0].unitPrice', '100,00 €', { place: undefined }),
          value('positions[0].discount', '10 %', { place: undefined }),
        ].map((each) => each),
        [
          {
            field: 'positions[0].amount',
            value: '270.00',
            rule: 'QUANTITY_TIMES_PRICE',
            from: ['positions[0].quantity', 'positions[0].unitPrice', 'positions[0].discount'],
            doubts: ['NEGATIVE_ON_AN_INVOICE'],
            stops: stopsOf(['NEGATIVE_ON_AN_INVOICE']),
          },
        ],
      ),
      'de',
      say,
    )!;

    const line = group.rows[0];
    expect(line.value).toMatch(/^270,00\s€$/);
    expect(line.derived).toBe(
      '3 × 100,00 € · discount 10 % · computed: quantity times unit price, less the discount',
    );
    expect(line.doubts).toEqual([
      'Description: said PAGE_WITHOUT_TEXT',
      'Amount: said NEGATIVE_ON_AN_INVOICE',
    ]);
    expect(line.placeless).toBe('The page is a picture: rechnum cannot show the place on it yet.');
  });

  // A currency not printed as a value of its own, computed from the total, still names the amounts.
  it('names a computed amount in the currency computed from the total', () => {
    const detail = invoice(
      [value('positions[0].quantity', '2'), value('positions[0].unitPrice', '5,00')],
      [
        {
          field: 'positions[0].amount',
          value: '10.00',
          rule: 'QUANTITY_TIMES_PRICE',
          from: ['positions[0].quantity', 'positions[0].unitPrice'],
          doubts: [],
          stops: [],
        },
        {
          field: 'amounts.currency',
          value: 'EUR',
          rule: 'CURRENCY_OF_THE_TOTAL',
          from: ['amounts.gross'],
          doubts: [],
          stops: [],
        },
      ],
    );
    detail.values = detail.values.filter((each) => each.field !== 'amounts.currency');

    expect(positionsGroup(detail, 'de', say)!.rows[0].value).toMatch(/^10,00\s€$/);
  });

  // Cut off: none read, and the sum says why.
  it('shows the sum alone when no line was read, with what its check found', () => {
    const group = positionsGroup(
      invoice(
        [],
        [
          {
            field: 'positionsSum',
            value: '0.00',
            rule: 'SUM_OF_POSITIONS',
            from: [],
            doubts: ['POSITIONS_CUT_OFF'],
            stops: stopsOf(['POSITIONS_CUT_OFF']),
          },
        ],
      ),
      'de',
      say,
    )!;

    expect(group.rows.map((row) => row.key)).toEqual(['positionsSum']);
    expect(group.rows[0].doubts).toEqual(['said POSITIONS_CUT_OFF']);
    expect(group.rows[0].derived).toBe("computed: the sum of the positions' amounts");
    expect(group.rows[0].value).toMatch(/^0,00\s€$/);
  });

  // After every one read or added, and every one removed: its place keeps its corrections (ADR 0052).
  it('places a new position after every one there, removed ones too', () => {
    const read = invoice([value('positions[0].description', 'Papier')]);

    expect(nextPosition(invoice([]))).toBe(0);
    expect(nextPosition(read)).toBe(1);
    expect(
      nextPosition({
        ...read,
        changes: [
          {
            field: 'positions[4].amount',
            changedAt: '2026-11-25T10:00:00Z',
            changedBy: { firstName: 'Anna', lastName: 'Neumann' },
            enteredByHand: false,
          },
        ],
      }),
    ).toBe(5);
  });

  // Typed by a person: no place on the document, and no confidence of the analysis.
  it('says a position a person typed has no place on the document', () => {
    const read = invoice(
      [value('positions[0].description', 'Toner', { place: undefined })],
      [
        {
          field: 'positionsSum',
          value: '0.00',
          rule: 'SUM_OF_POSITIONS',
          from: [],
          doubts: [],
          stops: [],
        },
      ],
    );
    const group = positionsGroup(
      {
        ...read,
        changes: [
          {
            field: 'positions[0].description',
            changedAt: '2026-11-25T10:00:00Z',
            changedBy: { firstName: 'Anna', lastName: 'Neumann' },
            enteredByHand: false,
          },
        ],
      },
      'de',
      say,
    )!;

    expect(group.rows[0].changed).toBe(true);
    expect(group.rows[0].confidence).toBeNull();
    expect(group.rows[0].derived).toBeNull();
    expect(group.rows[0].placeless).toBe(
      'Typed by a person: the position has no place on the document.',
    );
  });
});
