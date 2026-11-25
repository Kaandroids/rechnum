import { ComputedValue, InvoiceDetail, InvoiceValue, TaxReason } from '../api';
import { calendarDay } from './invoice-format';
import type { ValueGroup, ValueRow } from './invoice-values';

/** Builds the row of a value read, by its fields, as the other groups do. */
export type RowOf = (key: string, label: string, ...fields: string[]) => ValueRow;

/** The fields of call B a group shows, read or computed (ADR 0050). */
type AmountGroup = Omit<ValueGroup, 'doubts'>;

/** At most this many rates: the three of German VAT (0, 7 and 19 %), as the backend takes them. */
export const RATES = 3;

/** The payment methods call B chooses among, in words. */
export function methodLabel(method: string): string {
  switch (method) {
    case 'TRANSFER':
      return $localize`:payment method:Transfer`;
    case 'DIRECT_DEBIT':
      return $localize`:payment method:Direct debit`;
    case 'CARD':
      return $localize`:payment method:Card`;
    case 'CASH':
      return $localize`:payment method:Cash`;
    case 'PAYPAL':
      return $localize`:payment method:PayPal`;
    case 'OTHER':
      return $localize`:payment method:Other`;
    default:
      return method;
  }
}

/** Whether the invoice is paid, in words. */
export function paidLabel(paid: string): string {
  switch (paid) {
    case 'PAID':
      return $localize`:paid:paid`;
    case 'COLLECTED':
      return $localize`:paid:collected by direct debit`;
    case 'OPEN':
      return $localize`:paid:open`;
    default:
      return paid;
  }
}

export const METHODS = ['TRANSFER', 'DIRECT_DEBIT', 'CARD', 'CASH', 'PAYPAL', 'OTHER'];
export const PAID = ['PAID', 'COLLECTED', 'OPEN'];

/** The tax notes call B reads, each in words. */
export const TAX_NOTES: [string, () => string][] = [
  ['taxNotes.reverseCharge', () => $localize`Note on reverse charge`],
  ['taxNotes.intraCommunitySupply', () => $localize`Note on an intra-community supply`],
  ['taxNotes.smallBusiness', () => $localize`Note on a small business`],
  ['taxNotes.exemption', () => $localize`Note on a tax exemption`],
  ['taxNotes.marginScheme', () => $localize`Note on the margin scheme`],
  ['taxNotes.travelServices', () => $localize`Note on travel services`],
  ['taxNotes.triangularTrade', () => $localize`Note on a triangular trade`],
  ['taxNotes.selfBilling', () => $localize`Note on self-billing`],
];

/**
 * The amounts, the payment and the tax of an invoice (design canvas version 137, "Beträge, Zahlung
 * und Steuer"): call B's values as printed, the values a rule computed with how, marked "=", and
 * the tax case as a hint with its reasons. One rate shows its tax as a row of its own; several show
 * a row per rate first.
 */
export function amountGroups(invoice: InvoiceDetail, locale: string, row: RowOf): AmountGroup[] {
  const read = new Map(invoice.values.map((value) => [value.field, value]));
  const computed = new Map((invoice.computed ?? []).map((value) => [value.field, value]));
  const known = (field: string) => read.has(field) || computed.has(field);
  const currency = read.get('amounts.currency')?.value ?? computed.get('amounts.currency')?.value;

  // A value read, or one a rule computed: then as data in the user's language, with how, and the
  // places of what it was computed from.
  const value = (key: string, label: string, field: string): ValueRow => {
    const made = read.has(field) ? undefined : computed.get(field);
    if (!made) {
      return row(key, label, field);
    }
    const sources = invoice.values.filter((each) =>
      made.from.some((from) => each.field === from || each.field.startsWith(`${from}[`)),
    );
    const places = sources.flatMap((each) => (each.place ? [each.place] : []));
    return {
      ...row(key, label, 'none'),
      value: shown(field, made.value, currency, locale),
      doubts: made.doubts,
      derived: ruleText(made, read),
      computed: true,
      places,
      placeless:
        places.length > 0
          ? null
          : $localize`Computed from values that have no place on the document.`,
      // Computed, so not changed itself: a person changes what it is computed from.
      fields: [],
    };
  };
  // The first of these the invoice has, as one rate's tax may be printed as the total or the rate's.
  const first = (key: string, label: string, ...fields: string[]) =>
    value(key, label, fields.find(known) ?? fields[0]);

  const rates = indices(invoice, 'amounts.rates');
  const rateText = (index: number) => {
    const rate =
      read.get(`amounts.rates[${index}].rate`) ?? computed.get(`amounts.rates[${index}].rate`);
    return rate ? shown('amounts.rates[].rate', rate.value ?? '', currency, locale) : '';
  };
  const several = rates.length > 1;
  const advances = indices(invoice, 'amounts.advances');
  const gross = read.get('amounts.gross')?.value ?? computed.get('amounts.gross')?.value;
  const refund = !!gross && Number(gross) < 0;

  const amounts: ValueRow[] = [
    ...(several
      ? rates.map((index) => {
          const net = first(`rate${index}`, '', `amounts.rates[${index}].net`);
          const tax = first(`rate${index}`, '', `amounts.rates[${index}].tax`);
          return {
            ...net,
            label: $localize`Net at ${rateText(index)}:rate:`,
            value:
              net.value === null && tax.value === null
                ? null
                : $localize`${net.value ?? '–'}:net: · VAT ${tax.value ?? '–'}:tax:`,
            confidence: lowest(net.confidence, tax.confidence),
            doubts: [...new Set([...net.doubts, ...tax.doubts])],
            found: net.found && tax.found,
            places: [...net.places, ...tax.places],
            fields: [...net.fields, ...tax.fields],
            changed: net.changed || tax.changed,
            computed: net.computed || tax.computed,
          };
        })
      : []),
    first('net', $localize`Net total`, 'amounts.net'),
    rates.length === 1
      ? first(
          'tax',
          $localize`VAT ${rateText(rates[0])}:rate:`,
          'amounts.tax',
          'amounts.rates[0].tax',
        )
      : first('tax', $localize`VAT`, 'amounts.tax'),
    first('gross', $localize`Gross total`, 'amounts.gross'),
    ...advances.map((index) => {
      const advance = first(
        `advance${index}`,
        $localize`Advance payment ${index + 1}:number:`,
        `amounts.advances[${index}].gross`,
        `amounts.advances[${index}].net`,
      );
      return {
        ...advance,
        fields: ['description', 'net', 'tax', 'gross']
          .map((part) => `amounts.advances[${index}].${part}`)
          .filter((field) => read.has(field)),
      };
    }),
    ...(known('amounts.payable')
      ? [first('payable', $localize`Amount payable`, 'amounts.payable')]
      : []),
    currencyRow(value('currency', $localize`Currency`, 'amounts.currency'), read),
  ];

  const due = value('due', refund ? $localize`Refund by` : $localize`Due on`, 'payment.dueDate');
  const discount = ['payment.discountRate', 'payment.discountDate', 'payment.discountAmount'].some(
    known,
  );
  const payment: ValueRow[] = [
    {
      ...due,
      derived:
        due.derived ??
        (refund && due.value !== null
          ? $localize`The amount is negative: you get money back.`
          : null),
    },
    ...(discount
      ? [
          value('discountRate', $localize`Cash discount`, 'payment.discountRate'),
          value('discountDate', $localize`Cash discount until`, 'payment.discountDate'),
          value('discountAmount', $localize`Cash discount amount`, 'payment.discountAmount'),
        ]
      : []),
    choice(row('method', $localize`Payment method`, 'payment.method'), read, methodLabel, METHODS),
    choice(row('paid', $localize`Paid`, 'payment.paid'), read, paidLabel),
    row('iban', $localize`IBAN`, 'payment.iban'),
    ...(read.has('payment.bic') ? [row('bic', $localize`BIC`, 'payment.bic')] : []),
    row('reference', $localize`Payment reference`, 'payment.reference'),
  ];

  const notes = TAX_NOTES.filter(([field]) => read.has(field));
  const tax: ValueRow[] = [
    taxCase(invoice, read, row, rates.map(rateText).filter(Boolean), locale),
    ...(notes.length > 0
      ? notes.map(([field]) => row(`note-${field}`, $localize`Tax note`, field))
      : [row('note', $localize`Tax note`, 'none')]),
  ];

  return [
    { key: 'amounts', label: $localize`:group of values:Amounts`, rows: amounts },
    { key: 'payment', label: $localize`:group of values:Payment`, rows: payment },
    { key: 'tax', label: $localize`:group of values:Tax`, rows: tax },
  ];
}

// The lower of two confidences; none where neither has one, as for values a person typed.
function lowest(...confidences: (number | null)[]): number | null {
  const known = confidences.filter((each) => each !== null);
  return known.length > 0 ? Math.min(...known) : null;
}

/** The indices of a list's entries the invoice has values of, such as the rates. */
export function indices(invoice: InvoiceDetail, list: string): number[] {
  const found = new Set<number>();
  const pattern = new RegExp(`^${list.replace('.', '\\.')}\\[(\\d+)]\\.`);
  for (const each of [...invoice.values, ...(invoice.computed ?? [])]) {
    const match = pattern.exec(each.field);
    if (match) {
      found.add(Number(match[1]));
    }
  }
  return [...found].sort((a, b) => a - b);
}

// The currency as data, such as EUR, not as printed, such as €.
function currencyRow(row: ValueRow, read: Map<string, InvoiceValue>): ValueRow {
  const value = read.get('amounts.currency')?.value;
  return value && !row.computed ? { ...row, value } : row;
}

// A choice is shown as the option the analysis chose, not as the text it rests on.
function choice(
  row: ValueRow,
  read: Map<string, InvoiceValue>,
  label: (value: string) => string,
  options?: string[],
): ValueRow {
  const value = read.get(row.fields[0])?.value;
  if (!value || row.value === null) {
    return row;
  }
  return {
    ...row,
    value: label(value),
    derived: options
      ? $localize`chosen from: ${options.map(label).join(', ')}:options:`
      : row.derived,
  };
}

/** A value as data, in the user's language: an amount in its currency, a rate, a day. */
function shown(field: string, value: string, currency: string | undefined, locale: string): string {
  if (field.endsWith('.rate') || field === 'payment.discountRate') {
    return `${new Intl.NumberFormat(locale).format(Number(value))} %`;
  }
  if (field.endsWith('Date')) {
    return calendarDay(value, locale);
  }
  if (field === 'amounts.currency') {
    return value;
  }
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: currency ?? 'EUR' }).format(
      Number(value),
    );
  } catch {
    // A currency the browser does not know: the amount with its code, rather than none at all.
    return `${new Intl.NumberFormat(locale, { minimumFractionDigits: 2 }).format(Number(value))} ${currency}`;
  }
}

/** How a rule computed a value (ADR 0050), as the prototype says it: "computed: …". */
function ruleText(made: ComputedValue, read: Map<string, InvoiceValue>): string {
  switch (made.rule) {
    case 'TAX_IN_GROSS':
      return $localize`computed: the VAT contained in the gross amount`;
    case 'TAX_OF_NET':
      return $localize`computed: the rate applied to the net amount`;
    case 'SUM_OF_RATES':
      return $localize`computed: the sum of all rates`;
    case 'GROSS_LESS_TAX':
      return $localize`computed: gross total less VAT`;
    case 'GROSS_LESS_NET':
      return $localize`computed: gross total less net total`;
    case 'IMPLIED_BY_NET_AND_GROSS':
      return $localize`computed: the rate that net and gross total give`;
    case 'THE_ONLY_RATE':
      return $localize`computed: the only rate, so the totals are its own`;
    case 'GROSS_LESS_ADVANCES':
      return $localize`computed: gross total less the advance payments`;
    case 'DAYS_FROM_INVOICE_DATE':
      return $localize`computed: the days printed, counted from the invoice date`;
    case 'DAYS_FROM_RECEIPT':
      return $localize`computed: the days printed, counted from the day the document arrived`;
    case 'DAYS_FROM_DELIVERY':
      return $localize`computed: the days printed, counted from the delivery date`;
    case 'DISCOUNT_OF_TOTAL': {
      const rate = read.get('payment.discountRate')?.printed;
      const gross = read.get('amounts.gross')?.printed;
      return rate && gross
        ? $localize`computed: ${rate}:rate: of ${gross}:gross:`
        : $localize`computed: the cash discount rate of the gross total`;
    }
    case 'CURRENCY_OF_THE_TOTAL':
      return $localize`computed: the currency of the gross total`;
    default:
      return $localize`computed`;
  }
}

/**
 * The tax case as a hint (ADR 0050): what the invoice says about its tax, with the reasons and the
 * places they rest on. Not a value a person changes: the booking key, set later by the account
 * assignment, is.
 */
function taxCase(
  invoice: InvoiceDetail,
  read: Map<string, InvoiceValue>,
  row: RowOf,
  rates: string[],
  locale: string,
): ValueRow {
  const hint = invoice.taxCase;
  // Not a value a person changes: no fields of its own.
  const base = { ...row('case', $localize`Tax case`, 'none'), fields: [] };
  if (!hint) {
    return base;
  }
  const reasons = hint.reasons.map((reason) => reasonText(reason, read, locale));
  const places = hint.reasons.flatMap((reason) =>
    invoice.values
      .filter((each) => each.field === reason.field || each.field.startsWith(`${reason.field}.`))
      .flatMap((each) => (each.place ? [each.place] : [])),
  );
  return {
    ...base,
    value: caseLabel(hint.taxCase, rates, locale),
    derived: [
      $localize`because: ${reasons.join(' · ')}:reasons:`,
      $localize`Only a hint from the document: the booking key is set later by the account assignment.`,
    ].join('\n'),
    places,
    placeless: places.length > 0 ? null : $localize`The reasons have no place on the document.`,
  };
}

function caseLabel(taxCase: string, rates: string[], locale: string): string {
  switch (taxCase) {
    case 'REGULAR':
      return rates.length > 0
        ? // "7 % und 19 %": joined in the user's language.
          $localize`Regular taxation, ${new Intl.ListFormat(locale, { type: 'conjunction' }).format(rates)}:rates:`
        : $localize`Regular taxation`;
    case 'REVERSE_CHARGE':
      return $localize`Notes on reverse charge (§ 13b)`;
    case 'INTRA_COMMUNITY_ACQUISITION':
      return $localize`Notes on an intra-community acquisition`;
    case 'SMALL_BUSINESS':
      return $localize`Notes on a small business (§ 19)`;
    case 'EXEMPT':
      return $localize`Notes on a tax exemption`;
    case 'MARGIN_SCHEME':
      return $localize`Notes on the margin scheme`;
    default:
      return $localize`:tax case:Unclear`;
  }
}

function reasonText(reason: TaxReason, read: Map<string, InvoiceValue>, locale: string): string {
  const country = reason.country ? countryName(reason.country, locale) : '';
  switch (reason.reason) {
    case 'NOTE': {
      const note = read.get(reason.field)?.printed;
      return note ? $localize`note “${note}:note:”` : $localize`a tax note`;
    }
    case 'TAX_SHOWN':
      return $localize`VAT shown`;
    case 'NO_TAX_SHOWN':
      return $localize`no VAT shown`;
    case 'TAX_UNREADABLE':
      return $localize`VAT shown, but not readable`;
    case 'SENDER_IN_GERMANY':
      return $localize`sender in Germany`;
    case 'SENDER_IN_THE_EU':
      return $localize`sender in ${country}:country:, in the EU`;
    case 'SENDER_OUTSIDE_THE_EU':
      return $localize`sender in ${country}:country:, outside the EU`;
    case 'SENDER_UNKNOWN':
      return $localize`the document does not say where the sender is`;
    default:
      return reason.reason;
  }
}

function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
  } catch {
    // A code the browser does not know: shown as it is.
    return code;
  }
}
