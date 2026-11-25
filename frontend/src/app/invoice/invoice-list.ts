import { InvoiceSummary, Sum } from '../api';
import { methodLabel } from './invoice-amounts';
import { calendarDay } from './invoice-format';

/** How the payment of an invoice stands, as the list filters it. */
export type Payment = InvoiceSummary['payment'];

/** One line of the "due or paid" column: what matters on top, a date under it. */
export interface DueLine {
  text: string;
  tone: 'urgent' | 'late' | 'plain' | 'small';
}

/** The tax cases the analysis derives (ADR 0050), as the filter offers them. */
export const TAX_CASES = [
  'REGULAR',
  'REVERSE_CHARGE',
  'INTRA_COMMUNITY_ACQUISITION',
  'SMALL_BUSINESS',
  'EXEMPT',
  'MARGIN_SCHEME',
  'UNCLEAR',
];

export const PAYMENTS: Payment[] = ['OPEN', 'SOON', 'OVERDUE', 'PAID'];

/** The tax case as the filter names it. */
export function taxCaseLabel(taxCase: string): string {
  switch (taxCase) {
    case 'REGULAR':
      return $localize`:tax case:Regular taxation`;
    case 'REVERSE_CHARGE':
      return $localize`:tax case:Reverse charge`;
    case 'INTRA_COMMUNITY_ACQUISITION':
      return $localize`:tax case:Intra-community acquisition`;
    case 'SMALL_BUSINESS':
      return $localize`:tax case:Small business`;
    case 'EXEMPT':
      return $localize`:tax case:Tax exempt`;
    case 'MARGIN_SCHEME':
      return $localize`:tax case:Margin scheme`;
    case 'UNCLEAR':
      return $localize`:tax case:Unclear`;
    default:
      return taxCase;
  }
}

/**
 * The tax case as a row's tag (design canvas version 157): short, and none for regular taxation, the
 * case most invoices are, so the others stand out.
 */
export function taxTag(taxCase: string | null | undefined): string | null {
  switch (taxCase) {
    case null:
    case undefined:
    case 'REGULAR':
      return null;
    case 'REVERSE_CHARGE':
      return $localize`:tax tag:Reverse charge`;
    case 'INTRA_COMMUNITY_ACQUISITION':
      return $localize`:tax tag:Intra-community`;
    case 'SMALL_BUSINESS':
      return $localize`:tax tag:§ 19 UStG`;
    case 'EXEMPT':
      return $localize`:tax tag:Tax exempt`;
    case 'MARGIN_SCHEME':
      return $localize`:tax tag:§ 25a UStG`;
    case 'UNCLEAR':
      return $localize`:tax tag:Tax case unclear`;
    default:
      return taxCase;
  }
}

/** How the payment stands, as the filter names it; open is every invoice not paid. */
export function paymentLabel(payment: Payment): string {
  switch (payment) {
    case 'OPEN':
      return $localize`:payment filter:Open`;
    case 'SOON':
      return $localize`:payment filter:Due within 7 days`;
    case 'OVERDUE':
      return $localize`:payment filter:Overdue`;
    case 'PAID':
      return $localize`:payment filter:Paid`;
  }
}

// Whole days from today to a calendar day, both as the user's calendar has them.
function daysUntil(day: string, today: Date): number {
  const [year, month, date] = day.split('-').map(Number);
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((Date.UTC(year, month - 1, date) - start) / 86_400_000);
}

// A day without its year, as "28.11." in German.
function short(day: string, locale: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, date)));
}

function dueIn(days: number): string {
  return days === 0
    ? $localize`due today`
    : days === 1
      ? $localize`due tomorrow`
      : $localize`due in ${days}:days: days`;
}

function discountIn(days: number): string {
  return days === 0
    ? $localize`cash discount today`
    : days === 1
      ? $localize`cash discount tomorrow`
      : $localize`cash discount in ${days}:days: days`;
}

/**
 * The "due or paid" column (design canvas version 157, variant B): at most two lines, what matters on
 * top. A near due date or cash discount says how near in words, a late one how late, so no colour
 * alone tells it (WCAG 1.4.1); otherwise the date, with a cash discount still to take under it. How
 * the payment stands comes from the server, by the day in Germany.
 */
export function dueLines(invoice: InvoiceSummary, today: Date, locale: string): DueLine[] {
  const day = (value: string) => calendarDay(value, locale);
  if (invoice.payment === 'PAID') {
    return [
      {
        text: invoice.paymentMethod
          ? $localize`paid · ${methodLabel(invoice.paymentMethod)}:method:`
          : $localize`paid`,
        tone: 'plain',
      },
    ];
  }
  const discount =
    invoice.discountDate && daysUntil(invoice.discountDate, today) >= 0
      ? invoice.discountDate
      : null;
  if (!invoice.dueDate) {
    return discount
      ? [{ text: $localize`Cash discount until ${day(discount)}:day:`, tone: 'plain' }]
      : [{ text: '–', tone: 'plain' }];
  }
  if ((invoice.gross ?? 0) < 0) {
    return [{ text: $localize`Refund by ${day(invoice.dueDate)}:day:`, tone: 'plain' }];
  }
  const due = daysUntil(invoice.dueDate, today);
  if (invoice.payment === 'OVERDUE') {
    const late = Math.max(1, -due);
    return [
      {
        text: late === 1 ? $localize`1 day overdue` : $localize`${late}:days: days overdue`,
        tone: 'late',
      },
      { text: day(invoice.dueDate), tone: 'small' },
    ];
  }
  if (due >= 0 && due <= 7) {
    return [
      { text: dueIn(due), tone: 'urgent' },
      { text: day(invoice.dueDate), tone: 'small' },
    ];
  }
  if (discount && daysUntil(discount, today) <= 7) {
    return [
      { text: discountIn(daysUntil(discount, today)), tone: 'urgent' },
      {
        // Both dates in one short line, without the year, so the column keeps two lines.
        text: $localize`until ${short(discount, locale)}:discount: · due ${short(invoice.dueDate, locale)}:due:`,
        tone: 'small',
      },
    ];
  }
  return [
    { text: day(invoice.dueDate), tone: 'plain' },
    ...(discount
      ? [{ text: $localize`Cash discount until ${day(discount)}:day:`, tone: 'small' as const }]
      : []),
  ];
}

/** An amount in its currency, in the user's language; one whose currency was not read says so. */
export function amount(value: number, currency: string | null | undefined, locale: string): string {
  if (!currency) {
    const number = new Intl.NumberFormat(locale, { minimumFractionDigits: 2 }).format(value);
    return $localize`${number}:amount: (currency unclear)`;
  }
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(value);
  } catch {
    // A code the browser does not know: the amount with its code, rather than none at all.
    return `${new Intl.NumberFormat(locale, { minimumFractionDigits: 2 }).format(value)} ${currency}`;
  }
}

/**
 * What the invoices found come to, one sum per currency, as the server counted them over all found,
 * also those not loaded yet: "6 invoices · together €2,415.31 and 1.152,00 (currency unclear)".
 */
export function sumText(found: number, sums: Sum[], locale: string): string {
  const invoices = found === 1 ? $localize`1 invoice` : $localize`${found}:count: invoices`;
  if (sums.length === 0) {
    return invoices;
  }
  const amounts = new Intl.ListFormat(locale, { type: 'conjunction' }).format(
    sums.map((sum) => amount(sum.amount, sum.currency, locale)),
  );
  return $localize`${invoices}:invoices: · together ${amounts}:amounts:`;
}
