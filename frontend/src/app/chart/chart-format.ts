/** The standards there are, as their codes. */
export type StandardCode = 'SKR03' | 'SKR04';

/** A standard as people write it: SKR 03. */
export function standardName(chart: string): string {
  return chart.replace(/^SKR(\d+)$/, 'SKR $1');
}

/** rechnum's categories (ADR 0055), in the order the page shows them. */
export const CATEGORIES = ['EXPENSE', 'REVENUE', 'BALANCE_OTHER'] as const;

export function categoryLabel(category: string): string {
  switch (category) {
    case 'EXPENSE':
      return $localize`:category of accounts:Expense`;
    case 'REVENUE':
      return $localize`:category of accounts:Revenue`;
    case 'BALANCE_OTHER':
      return $localize`:category of accounts:Balance sheet and other`;
    default:
      return category;
  }
}

/** Which invoices a category's accounts are candidates for. */
export function categoryInvoices(category: string): string {
  switch (category) {
    case 'EXPENSE':
      return $localize`for incoming invoices`;
    case 'REVENUE':
      return $localize`for outgoing invoices`;
    default:
      return $localize`for incoming and outgoing invoices`;
  }
}
