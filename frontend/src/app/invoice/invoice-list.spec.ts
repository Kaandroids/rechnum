import { InvoiceSummary } from '../api';
import { amount, dueLines, sumText, taxTag } from './invoice-list';

// Today, as the user's calendar has it: 25 November 2026.
const TODAY = new Date(2026, 10, 25, 9, 30);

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
  dueLines(invoice(details), TODAY, 'en').map((line) => `${line.tone}: ${line.text}`);

describe('the due or paid column', () => {
  // At most two lines, what matters on top, and never the colour alone: how near or late in words.
  it('says how near a due date is, and how late one past it is', () => {
    expect(lines({ dueDate: '2026-11-28', payment: 'SOON' })).toEqual([
      'urgent: due in 3 days',
      'small: Nov 28, 2026',
    ]);
    expect(lines({ dueDate: '2026-11-25', payment: 'SOON' })).toEqual([
      'urgent: due today',
      'small: Nov 25, 2026',
    ]);
    expect(lines({ dueDate: '2026-11-26', payment: 'SOON' })[0]).toBe('urgent: due tomorrow');
    expect(lines({ dueDate: '2026-11-15', payment: 'OVERDUE' })).toEqual([
      'late: 10 days overdue',
      'small: Nov 15, 2026',
    ]);
    expect(lines({ dueDate: '2026-11-24', payment: 'OVERDUE' })[0]).toBe('late: 1 day overdue');
  });

  // The cash discount near, the due date not: the discount on top, both dates under it in one line.
  it('puts a near cash discount on top, in two lines', () => {
    expect(lines({ dueDate: '2026-12-18', discountDate: '2026-11-28', payment: 'SOON' })).toEqual([
      'urgent: cash discount in 3 days',
      'small: until 11/28 · due 12/18',
    ]);
  });

  it('shows a date not near plainly, with a cash discount still to take under it', () => {
    expect(lines({ dueDate: '2026-12-18', discountDate: '2026-12-08' })).toEqual([
      'plain: Dec 18, 2026',
      'small: Cash discount until Dec 8, 2026',
    ]);
    // A cash discount past is no longer said.
    expect(lines({ dueDate: '2026-12-18', discountDate: '2026-11-20' })).toEqual([
      'plain: Dec 18, 2026',
    ]);
  });

  it('says paid, refunded or nothing to show', () => {
    expect(lines({ payment: 'PAID', paymentMethod: 'CARD' })).toEqual(['plain: paid · Card']);
    expect(lines({ payment: 'PAID' })).toEqual(['plain: paid']);
    // A refund is waited for, never late.
    expect(lines({ gross: -76.16, dueDate: '2026-12-08' })).toEqual([
      'plain: Refund by Dec 8, 2026',
    ]);
    expect(lines({})).toEqual(['plain: –']);
    expect(lines({ discountDate: '2026-12-08' })).toEqual([
      'plain: Cash discount until Dec 8, 2026',
    ]);
  });
});

describe('the amounts and the tax tag', () => {
  it('shows an amount in its currency, and one whose currency was not read as such', () => {
    expect(amount(-76.16, 'EUR', 'de')).toBe('-76,16 €');
    expect(amount(1152, null, 'de')).toBe('1.152,00 (currency unclear)');
  });

  // Regular taxation is what most invoices are: no tag, so the others stand out.
  it('tags every tax case but the regular one', () => {
    expect(taxTag('REGULAR')).toBeNull();
    expect(taxTag(null)).toBeNull();
    expect(taxTag('REVERSE_CHARGE')).toBe('Reverse charge');
    expect(taxTag('UNCLEAR')).toBe('Tax case unclear');
  });

  it('sums what is found, one sum per currency', () => {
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
