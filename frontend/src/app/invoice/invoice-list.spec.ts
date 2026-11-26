import { InvoiceSummary } from '../api';
import { money } from './invoice-format';
import { dueLines, sumText, taxTag } from './invoice-list';

function invoice(details: Partial<InvoiceSummary>): InvoiceSummary {
  return {
    id: 'inv-1',
    documentId: 'doc-1',
    arrivedAt: '2026-11-18T09:12:00Z',
    status: 'ANALYSED',
    checked: false,
    payment: 'OPEN',
    gross: 100,
    currency: 'EUR',
    ...details,
  };
}

const lines = (details: Partial<InvoiceSummary>) =>
  dueLines(invoice(details), 'en').map((line) => `${line.tone}: ${line.text}`);

describe('the due or paid column', () => {
  // At most two lines, what matters on top, and never the colour alone: how near or late in words,
  // by the server's day in Germany.
  it('says how near a due date is, and how late one past it is', () => {
    expect(lines({ dueDate: '2026-11-28', dueInDays: 3, payment: 'SOON' })).toEqual([
      'urgent: due in 3 days',
      'small: Nov 28, 2026',
    ]);
    expect(lines({ dueDate: '2026-11-25', dueInDays: 0, payment: 'SOON' })[0]).toBe(
      'urgent: due today',
    );
    expect(lines({ dueDate: '2026-11-26', dueInDays: 1, payment: 'SOON' })[0]).toBe(
      'urgent: due tomorrow',
    );
    expect(lines({ dueDate: '2026-11-15', dueInDays: -10, payment: 'OVERDUE' })).toEqual([
      'late: 10 days overdue',
      'small: Nov 15, 2026',
    ]);
    expect(lines({ dueDate: '2026-11-24', dueInDays: -1, payment: 'OVERDUE' })[0]).toBe(
      'late: 1 day overdue',
    );
  });

  // The cash discount near, the due date not: the discount on top, both dates short in one line.
  it('puts a near cash discount on top, in two lines', () => {
    expect(
      lines({
        dueDate: '2026-12-18',
        dueInDays: 23,
        discountDate: '2026-11-28',
        discountInDays: 3,
        payment: 'SOON',
      }),
    ).toEqual(['urgent: cash discount in 3 days', 'small: until 11/28 · due 12/18']);
  });

  it('shows a date not near plainly, with a cash discount still to take under it', () => {
    const plain = dueLines(
      invoice({
        dueDate: '2026-12-18',
        dueInDays: 23,
        discountDate: '2026-12-08',
        discountInDays: 13,
      }),
      'en',
    );
    expect(plain.map((line) => line.text)).toEqual([
      'Dec 18, 2026',
      'Cash discount until Dec 8, 2026',
    ]);
    // What the bare date is, for those who hear it or see no column head.
    expect(plain[0].label).toBe('Due on');
    // A cash discount past is no longer said.
    expect(
      lines({
        dueDate: '2026-12-18',
        dueInDays: 23,
        discountDate: '2026-11-20',
        discountInDays: -5,
      }),
    ).toEqual(['plain: Dec 18, 2026']);
  });

  it('says paid, collected, refunded or nothing to show', () => {
    expect(lines({ payment: 'PAID', paymentMethod: 'CARD' })).toEqual(['plain: paid · Card']);
    expect(lines({ payment: 'PAID' })).toEqual(['plain: paid']);
    expect(lines({ payment: 'COLLECTED', dueDate: '2026-11-15', dueInDays: -10 })).toEqual([
      'plain: to be collected by direct debit',
    ]);
    // A refund is waited for, never late.
    expect(lines({ gross: -76.16, dueDate: '2026-12-08', dueInDays: 13 })).toEqual([
      'plain: Refund by Dec 8, 2026',
    ]);
    const none = dueLines(invoice({}), 'en');
    expect(none.map((line) => line.text)).toEqual(['–']);
    expect(none[0].spoken).toBe('no due date');
    expect(lines({ discountDate: '2026-12-08', discountInDays: 13 })).toEqual([
      'plain: Cash discount until Dec 8, 2026',
    ]);
  });
});

describe('the amounts and the tax tag', () => {
  it('shows an amount in its currency, and one whose currency was not read as the number alone', () => {
    expect(money(-76.16, 'EUR', 'de')).toBe('-76,16 €');
    expect(money(1152, null, 'de')).toBe('1.152,00');
    expect(money(5, 'XYZ', 'de')).toContain('5,00');
  });

  // Regular taxation is what most invoices are: no tag, so the others stand out.
  it('tags every tax case but the regular one', () => {
    expect(taxTag('REGULAR')).toBeNull();
    expect(taxTag(null)).toBeNull();
    expect(taxTag('REVERSE_CHARGE')).toBe('Reverse charge');
    expect(taxTag('UNCLEAR')).toBe('Tax case unclear');
  });

  it('sums what is found, one sum per currency, an unread one said so', () => {
    expect(
      sumText(
        6,
        [
          { currency: 'EUR', amount: 3346.39 },
          { currency: null, amount: 1152 },
        ],
        'de',
      ),
    ).toBe('6 invoices · together 3.346,39 € und 1.152,00 (currency unclear)');
    expect(sumText(1, [], 'de')).toBe('1 invoice');
  });
});
