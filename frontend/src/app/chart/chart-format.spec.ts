import { categoryApplies, categoryLabel, categoryTone, standardName } from './chart-format';
import { CATEGORIES } from './testing';

describe('chart-format', () => {
  // A category's colour by the side of the books: money in green, out orange, assets blue, the rest
  // neutral; one the client does not know is neutral too.
  it('colours a category by the side of the books it is on', () => {
    expect(
      CATEGORIES.map((each) => categoryTone(each.code).match(/bg-(\w+)/)![1]).concat(
        categoryTone('TRAVEL').match(/bg-(\w+)/)![1],
      ),
    ).toEqual([
      'attention',
      'info',
      'success',
      'attention',
      'success',
      'ground',
      'ground',
      'ground',
      'surface',
      'ground',
    ]);
  });

  it('writes a standard as people write it', () => {
    expect(standardName('SKR03')).toBe('SKR 03');
    expect(standardName('SKR04')).toBe('SKR 04');
  });

  // rechnum's categories by their words, and the invoices the chart says each is proposed for; one the client does not
  // know by its code, and with nothing said of it.
  it('says each category and the invoices it applies to', () => {
    expect(CATEGORIES.map((each) => categoryLabel(each.code))).toEqual([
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
    const [expense, fixedAssets, , , prepaymentsReceived, reductionsReceived, , other, none] =
      CATEGORIES;
    expect(categoryApplies(expense)).toBe(
      'Proposed for incoming invoices: invoice, final invoice, receipt, self-billing credit note.',
    );
    expect(categoryApplies(fixedAssets)).toContain(
      'advance payment invoice, partial payment invoice',
    );
    expect(categoryApplies(prepaymentsReceived)).toBe(
      'Proposed for outgoing invoices: advance payment invoice, partial payment invoice.',
    );
    expect(categoryApplies(reductionsReceived)).toBe(
      'Proposed for incoming invoices: invoice correction.',
    );
    expect(categoryApplies(other)).toContain('Proposed for incoming and outgoing invoices:');
    expect(categoryApplies(none)).toContain('Never proposed for a position');
    expect(categoryApplies(undefined)).toBe('');
  });
});
