/** The standards there are, as their codes. */
export type StandardCode = 'SKR03' | 'SKR04';

/** A standard as people write it: SKR 03. */
export function standardName(chart: string): string {
  return chart.replace(/^SKR(\d+)$/, 'SKR $1');
}

/** rechnum's categories (ADR 0057), in the order the page shows them. */
export const CATEGORIES = [
  'EXPENSE',
  'FIXED_ASSET',
  'REVENUE',
  'PREPAYMENT_MADE',
  'PREPAYMENT_RECEIVED',
  'REDUCTION_RECEIVED',
  'REDUCTION_GRANTED',
  'OTHER_BALANCE',
  'NOT_FOR_POSITIONS',
] as const;

export function categoryLabel(category: string): string {
  switch (category) {
    case 'EXPENSE':
      return $localize`:category of accounts:Expense`;
    case 'FIXED_ASSET':
      return $localize`:category of accounts:Fixed assets`;
    case 'REVENUE':
      return $localize`:category of accounts:Revenue`;
    case 'PREPAYMENT_MADE':
      return $localize`:category of accounts:Prepayments made`;
    case 'PREPAYMENT_RECEIVED':
      return $localize`:category of accounts:Prepayments received`;
    case 'REDUCTION_RECEIVED':
      return $localize`:category of accounts:Reductions received`;
    case 'REDUCTION_GRANTED':
      return $localize`:category of accounts:Reductions granted`;
    case 'OTHER_BALANCE':
      return $localize`:category of accounts:Other assets and liabilities`;
    case 'NOT_FOR_POSITIONS':
      return $localize`:category of accounts:Not for positions`;
    default:
      return category;
  }
}

/** For which invoices, by direction and kind, a category's accounts are proposed (ADR 0057). */
export function categoryApplies(category: string): string {
  switch (category) {
    case 'EXPENSE':
      return $localize`Proposed for incoming invoices: invoice, final invoice, receipt.`;
    case 'FIXED_ASSET':
      return $localize`Proposed for incoming invoices: invoice, final invoice, receipt, advance and partial payment invoice.`;
    case 'REVENUE':
      return $localize`Proposed for outgoing invoices: invoice, final invoice, receipt, credit note.`;
    case 'PREPAYMENT_MADE':
      return $localize`Proposed for incoming invoices: advance and partial payment invoice.`;
    case 'PREPAYMENT_RECEIVED':
      return $localize`Proposed for outgoing invoices: advance and partial payment invoice.`;
    case 'REDUCTION_RECEIVED':
      return $localize`Proposed for incoming invoices: invoice correction, credit note.`;
    case 'REDUCTION_GRANTED':
      return $localize`Proposed for outgoing invoices: invoice correction, credit note.`;
    case 'OTHER_BALANCE':
      return $localize`Proposed for incoming and outgoing invoices: invoice, final invoice, receipt.`;
    case 'NOT_FOR_POSITIONS':
      return $localize`Never proposed for a position: booked by rules or from other entries, such as the bank, tax, depreciation or payroll.`;
    default:
      return '';
  }
}
