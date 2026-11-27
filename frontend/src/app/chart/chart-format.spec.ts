import { CATEGORIES, categoryApplies, categoryLabel, standardName } from './chart-format';

describe('chart-format', () => {
  it('writes a standard as people write it', () => {
    expect(standardName('SKR03')).toBe('SKR 03');
    expect(standardName('SKR04')).toBe('SKR 04');
  });

  // rechnum's categories by their words and the invoices they are proposed for; one the client does not know by its
  // code, and with nothing said of it.
  it('says each category and the invoices it applies to', () => {
    expect(CATEGORIES.map(categoryLabel)).toEqual([
      'Expense',
      'Fixed assets',
      'Revenue',
      'Prepayments made',
      'Prepayments received',
      'Reductions received',
      'Reductions granted',
      'Other assets and liabilities',
      'Not for positions',
    ]);
    expect(categoryLabel('TRAVEL')).toBe('TRAVEL');
    expect(categoryApplies('EXPENSE')).toBe(
      'Proposed for incoming invoices: invoice, final invoice, receipt.',
    );
    expect(categoryApplies('PREPAYMENT_RECEIVED')).toBe(
      'Proposed for outgoing invoices: advance and partial payment invoice.',
    );
    expect(categoryApplies('REDUCTION_RECEIVED')).toBe(
      'Proposed for incoming invoices: invoice correction, credit note.',
    );
    expect(categoryApplies('NOT_FOR_POSITIONS')).toContain('Never proposed for a position');
    // Every category the page offers says where it applies.
    expect(CATEGORIES.every((code) => categoryApplies(code) !== '')).toBe(true);
    expect(categoryApplies('TRAVEL')).toBe('');
  });
});
