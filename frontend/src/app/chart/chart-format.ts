import { Category } from '../api';

/** The standards there are, as their codes. */
export type StandardCode = 'SKR03' | 'SKR04';

/** A standard as people write it: SKR 03. */
export function standardName(chart: string): string {
  return chart.replace(/^SKR(\d+)$/, 'SKR $1');
}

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

/**
 * For which invoices, by direction and kind, a category's accounts are proposed, as the chart says (ADR 0057); nothing
 * for a category the page does not know.
 */
export function categoryApplies(category: Category | undefined): string {
  if (!category) {
    return '';
  }
  if (category.invoices.length === 0) {
    return $localize`Never proposed for a position: booked by rules or from other entries, such as the bank, tax, depreciation or payroll.`;
  }
  const directions =
    category.invoices.length > 1
      ? $localize`incoming and outgoing invoices`
      : category.invoices[0] === 'INCOMING'
        ? $localize`incoming invoices`
        : $localize`outgoing invoices`;
  const kinds = category.kinds.map(kindName).join(', ');
  return $localize`Proposed for ${directions}:directions:: ${kinds}:kinds:.`;
}

function kindName(kind: Category.KindsEnum): string {
  switch (kind) {
    case 'RECHNUNG':
      return $localize`:kind of invoice:invoice`;
    case 'SCHLUSSRECHNUNG':
      return $localize`:kind of invoice:final invoice`;
    case 'QUITTUNG':
      return $localize`:kind of invoice:receipt`;
    case 'GUTSCHRIFT':
      return $localize`:kind of invoice:self-billing credit note`;
    case 'ANZAHLUNGSRECHNUNG':
      return $localize`:kind of invoice:advance payment invoice`;
    case 'ABSCHLAGSRECHNUNG':
      return $localize`:kind of invoice:partial payment invoice`;
    case 'RECHNUNGSKORREKTUR':
      return $localize`:kind of invoice:invoice correction`;
  }
}

/**
 * The colour of a category's tag, by the side of the books it is on: money coming in green, going out orange, assets
 * blue; the rest neutral. A hint only: the tag always says the category in words.
 */
export function categoryTone(category: string): string {
  switch (category) {
    case 'REVENUE':
    case 'PREPAYMENT_RECEIVED':
      return 'border-success-line bg-success-surface text-success-ink';
    case 'EXPENSE':
    case 'PREPAYMENT_MADE':
      return 'border-attention-line bg-attention-surface text-attention-ink';
    case 'FIXED_ASSET':
      return 'border-info-line bg-info-surface text-info-ink';
    case 'NOT_FOR_POSITIONS':
      return 'border-subtle bg-surface text-muted';
    default:
      return 'border-line bg-ground text-ink';
  }
}
