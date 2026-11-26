import { categoryInvoices, categoryLabel, standardName } from './chart-format';

describe('chart-format', () => {
  it('writes a standard as people write it', () => {
    expect(standardName('SKR03')).toBe('SKR 03');
    expect(standardName('SKR04')).toBe('SKR 04');
  });

  // rechnum's categories by their words and the invoices they are for; one the client does not know by its code.
  it('says each category and the invoices it applies to', () => {
    expect(categoryLabel('EXPENSE')).toBe('Expense');
    expect(categoryLabel('REVENUE')).toBe('Revenue');
    expect(categoryLabel('BALANCE_OTHER')).toBe('Balance sheet and other');
    expect(categoryLabel('TRAVEL')).toBe('TRAVEL');
    expect(categoryInvoices('EXPENSE')).toBe('for incoming invoices');
    expect(categoryInvoices('REVENUE')).toBe('for outgoing invoices');
    expect(categoryInvoices('BALANCE_OTHER')).toBe('for incoming and outgoing invoices');
  });
});
