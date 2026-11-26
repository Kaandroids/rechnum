import { InvoiceDetail, InvoiceValue } from '../api';
import { money } from './invoice-format';
import type { ValueGroup, ValueRow } from './invoice-values';

/** The parts that mark a position's line on the document. */
const MARKED = ['description', 'unitPrice', 'amount'];

/** The parts of a position call C reads (ADR 0052), in the order their doubts are said. */
const PARTS = ['description', 'quantity', 'unit', 'unitPrice', 'discount', 'amount', 'rate'];

/**
 * The invoice's positions as one group of the window (#451, design canvas version 177, "Rechnung ·
 * Positionen und Konten"): each item line in one row, its description and net amount, its quantity,
 * price and rate under it once opened, and the place of its line on the document. Their sum closes
 * the group, with what its check against the invoice's amounts found. None for an invoice read
 * before call C, or one without item lines.
 */
export function positionsGroup(
  invoice: InvoiceDetail,
  locale: string,
  say: (codes: string[]) => string[],
): Omit<ValueGroup, 'doubts'> | null {
  const read = new Map(invoice.values.map((value) => [value.field, value]));
  const computed = new Map((invoice.computed ?? []).map((value) => [value.field, value]));
  const currency = read.get('amounts.currency')?.value ?? undefined;
  const count = positionCount(invoice);
  const sum = computed.get('positionsSum');
  if (count === 0 && !sum) {
    return null;
  }
  const rows: ValueRow[] = [];
  for (let index = 0; index < count; index++) {
    const field = (part: string) => `positions[${index}].${part}`;
    const values = PARTS.map((part) => read.get(field(part))).filter(
      (value): value is InvoiceValue => value !== undefined,
    );
    const amount = read.get(field('amount'));
    const madeAmount = amount ? undefined : computed.get(field('amount'));
    // Its line by what tells it apart: a quantity of 3 or a rate of 19 % stands anywhere on the page, and the
    // analysis takes the first it finds (TODO(#466): look for a position's cells on its own line).
    const places = MARKED.flatMap((part) => {
      const place = read.get(field(part))?.place;
      return place ? [place] : [];
    });
    rows.push({
      key: `position-${index}`,
      label: read.get(field('description'))?.printed ?? $localize`Position ${index + 1}:number:`,
      // As printed, as the other values are; a computed one as data in the user's language.
      value: amount?.printed
        ? amount.printed
        : madeAmount
          ? money(Number(madeAmount.value), currency, locale)
          : null,
      confidence: values.length > 0 ? Math.min(...values.map((value) => value.confidence)) : null,
      doubts: PARTS.flatMap((part) => {
        const value = read.get(field(part));
        return value ? say(value.doubts).map((text) => `${partLabel(part)}: ${text}`) : [];
      }),
      found: values.length > 0 && values.every((value) => !!value.place),
      derived: details(read, field, madeAmount !== undefined),
      places,
      placeless:
        places.length > 0 ? null : $localize`The analysis did not find this line on the document.`,
      fields: [],
      changed: false,
      computed: false,
    });
  }
  if (sum) {
    const amounts = invoice.values.filter((value) => sum.from.includes(value.field));
    rows.push({
      key: 'positionsSum',
      label: $localize`Sum of the positions`,
      value: money(Number(sum.value), currency, locale),
      confidence: null,
      doubts: say(sum.doubts),
      found: false,
      derived:
        sum.doubts.length > 0
          ? null
          : $localize`computed: the positions' amounts; they make the invoice's amounts`,
      places: amounts.flatMap((value) => (value.place ? [value.place] : [])),
      placeless: $localize`A sum of the positions is printed nowhere: it is computed from them.`,
      fields: [],
      changed: false,
      computed: true,
    });
  }
  return { key: 'positions', label: $localize`:group of values:Positions`, rows };
}

/** How many positions the invoice has: as many as the highest index of their values. */
function positionCount(invoice: InvoiceDetail): number {
  let count = 0;
  for (const each of [...invoice.values, ...(invoice.computed ?? [])]) {
    const match = /^positions\[(\d+)]\./.exec(each.field);
    if (match) {
      count = Math.max(count, Number(match[1]) + 1);
    }
  }
  return count;
}

// "3 Stk. × 58,90 € · VAT 19 % · discount 10 %", as printed; what is not printed is left out.
function details(
  read: Map<string, InvoiceValue>,
  field: (part: string) => string,
  amountComputed: boolean,
): string | null {
  const printed = (part: string) => read.get(field(part))?.printed ?? null;
  const quantity = [printed('quantity'), printed('unit')].filter((part) => part).join(' ');
  const parts = [
    quantity && printed('unitPrice')
      ? `${quantity} × ${printed('unitPrice')}`
      : quantity || printed('unitPrice'),
    printed('rate') ? $localize`VAT ${printed('rate')}:rate:` : null,
    printed('discount') ? $localize`discount ${printed('discount')}:discount:` : null,
    amountComputed ? $localize`amount computed: quantity times unit price` : null,
  ].filter((part): part is string => !!part);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function partLabel(part: string): string {
  switch (part) {
    case 'description':
      return $localize`:part of a position:Description`;
    case 'quantity':
      return $localize`:part of a position:Quantity`;
    case 'unit':
      return $localize`:part of a position:Unit`;
    case 'unitPrice':
      return $localize`:part of a position:Unit price`;
    case 'discount':
      return $localize`:part of a position:Discount`;
    case 'amount':
      return $localize`:part of a position:Amount`;
    default:
      return $localize`:part of a position:VAT rate`;
  }
}
