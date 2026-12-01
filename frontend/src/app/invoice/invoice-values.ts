import { formatDate } from '@angular/common';
import { InvoiceDetail, InvoiceValue, Place, ValueChange } from '../api';
import { personName } from '../document/document-format';
import {
  amountGroups,
  currencyOf,
  indices,
  METHODS,
  methodLabel,
  PAID,
  paidLabel,
  RATES,
  refund,
  TAX_NOTES,
} from './invoice-amounts';
import { partLabel, positionsGroup } from './invoice-positions';
import type { Chart, RowAccount } from './position-accounts';
import { calendarDay, kindLabel } from './invoice-format';

const NOT_PRINTED = () => $localize`This value is not printed on the document.`;

/** A value the law requires that the document does not show (ADR 0062). */
export const REQUIRED = 'REQUIRED_MISSING';

/** Why a value missing from the document holds the invoice, as its row says it. */
function requiredText(): string {
  return $localize`Required by § 14 UStG`;
}

/** A value the law requires that the document does not show (ADR 0062), in words. */
export interface Missing {
  /** What is missing, as the check tab heads it: the value, or the part of the row that is. */
  what: string;
  /** Why it holds the invoice, as the row says it under its value. */
  why: string;
  /** What a person can do, as the check tab says it. */
  ask: string;
  /** The finding's name in the check tab where it is one of several rows; none for the row's own. */
  label?: string;
  /** False for a row whose finding the check tab lists at another row, so it is listed once. */
  listed: boolean;
}

/** Whether a row shows what stops the invoice (◆): a doubt that stops, or a value missing. */
export function stops(row: ValueRow): boolean {
  return row.doubts.length > 0 || row.missing !== null;
}

/** Whether the check tab lists a row as a finding of its own, and its group counts it. */
export function listed(row: ValueRow): boolean {
  return row.doubts.length > 0 || (row.missing?.listed ?? false);
}

// What a row says of the fields it shows that the law requires and the document lacks: of a part,
// such as the postcode beside a city printed, which part it is.
function missingOf(absent: string[], fields: string[]): Missing | null {
  if (absent.length === 0) {
    return null;
  }
  const part = absent.length < fields.length ? PART_LABELS[absent[0]]?.() : undefined;
  return {
    what: part
      ? $localize`${part}:part: missing on the document`
      : $localize`Missing on the document`,
    why: requiredText(),
    ask: $localize`An invoice must state this (§ 14 UStG). Please ask the sender for a corrected invoice, or add the value.`,
    listed: true,
  };
}

// The VAT ID and the tax number: either is enough (§ 14 Abs. 4 Nr. 2 UStG), so where the document
// shows neither, both rows are marked and the check tab lists them as one finding.
function eitherOf(vatId: ValueRow, taxNumber: ValueRow): ValueRow[] {
  if (!vatId.missing || !taxNumber.missing) {
    return [vatId, taxNumber];
  }
  const missing: Missing = {
    what: $localize`Missing on the document`,
    why: $localize`Required by § 14 UStG: the VAT ID or the tax number, either is enough`,
    ask: $localize`An invoice must state its sender's VAT ID or tax number (§ 14 UStG); either is enough. Please ask the sender for a corrected invoice, or add one of them.`,
    label: $localize`VAT ID or tax number`,
    listed: true,
  };
  return [
    { ...vatId, missing },
    { ...taxNumber, missing: { ...missing, listed: false } },
  ];
}

// Pieces closer than this, in shares of the page's width, are one stretch of text, as a word apart.
const NEAR = 0.03;

/**
 * Pieces of one value side by side on a line, such as a postcode and a city, joined into one place:
 * so they are marked as one, not as boxes that touch or overlap.
 */
export function joined(places: Place[]): Place[] {
  const result: Place[] = [];
  for (const place of [...places].sort((a, b) => a.page - b.page || a.x - b.x)) {
    const line = result.find(
      (each) =>
        each.page === place.page &&
        each.y < place.y + place.height &&
        place.y < each.y + each.height &&
        place.x - (each.x + each.width) < NEAR,
    );
    if (!line) {
      result.push({ ...place });
      continue;
    }
    const right = Math.max(line.x + line.width, place.x + place.width);
    const bottom = Math.max(line.y + line.height, place.y + place.height);
    line.y = Math.min(line.y, place.y);
    line.width = right - line.x;
    line.height = bottom - line.y;
  }
  return result;
}

/** Why values read have no place to show; the same words for a value derived from them. */
function placeless(values: InvoiceValue[]): string {
  return values.some((value) => value.doubts.includes('PAGE_WITHOUT_TEXT'))
    ? $localize`The page is a picture: rechnum cannot show the place on it yet.`
    : $localize`The analysis did not find this value on the document.`;
}

/**
 * A value's doubts that are information only (ADR 0062): those the backend does not name among its
 * `stops`. A confidence below the minimum is left out: the row marks it by its confidence instead.
 */
export function informing(value: { doubts: string[]; stops: string[] }): string[] {
  return information(value).filter((code) => code !== 'LOW_CONFIDENCE');
}

/** All of a value's doubts that are information only, a confidence below the minimum among them. */
export function information(value: { doubts: string[]; stops: string[] }): string[] {
  return value.doubts.filter((code) => !value.stops.includes(code));
}

/** Whether a value is read with less confidence than the minimum, as information only (ADR 0062). */
export function unsure(value: { doubts: string[]; stops: string[] }): boolean {
  return value.doubts.includes('LOW_CONFIDENCE') && !value.stops.includes('LOW_CONFIDENCE');
}

/** A value as the window shows it. */
export interface ValueRow {
  key: string;
  label: string;
  /** As printed; null when the document does not print it. */
  value: string | null;
  /** The model's own, in percent; null for what is not printed or derived. */
  confidence: number | null;
  /**
   * Why the value keeps the invoice from going on (◆), each in words; empty if nothing does. A value
   * missing is said by `missing`, not here.
   */
  doubts: string[];
  /** What is only for information about it (ⓘ), each in words, as the backend tells them apart. */
  notes: string[];
  /** Read with less confidence than the minimum: information, shown by its confidence. */
  unsure: boolean;
  /** A value the law requires that the document does not show (ADR 0062); null if none is. */
  missing: Missing | null;
  /** Found on the document: the evidence that it is printed. */
  found: boolean;
  /** How a derived value came about, such as from the delivery date; null for a value read. */
  derived: string | null;
  /** Where it stands on the document; for a derived value, where what it came from stands. */
  places: Place[];
  /** Why there is no place to show, in words; null when there is one. */
  placeless: string | null;
  /** The fields of call A the row shows, such as a postcode and a city; none for a derived value. */
  fields: string[];
  /** Changed by a person (ADR 0045): no longer the analysis's reading. */
  changed: boolean;
  /** Computed by a rule from other values, not read (ADR 0050): marked "=". */
  computed: boolean;
  /** A position's parts as printed, for its details; none for another value. */
  parts?: PositionParts;
  /**
   * A position's account (ADR 0053); null while it has none, undefined for another value or while
   * the invoice's positions get none.
   */
  account?: RowAccount | null;
  /** Of a position, why its account or booking key keeps the invoice from going on, also in `doubts`. */
  accountDoubts?: string[];
  /** Of a position, what is only for information about its account or booking key, also in `notes`. */
  accountNotes?: string[];
}

/** A position's figures as its details show them, each as printed; null where it prints none. */
export interface PositionParts {
  /** Its place in call C's list. */
  place: number;
  quantity: string | null;
  unitPrice: string | null;
  rate: string | null;
  discount: string | null;
  /** How its amount was computed, where it was; null for one printed. */
  computedHow: string | null;
}

export interface ValueGroup {
  key:
    'document' | 'identity' | 'sender' | 'recipient' | 'amounts' | 'payment' | 'tax' | 'positions';
  label: string;
  rows: ValueRow[];
  /** How many findings among its values keep the invoice from going on (◆). */
  doubts: number;
  /** How many of its values have information only (ⓘ). */
  notes: number;
}

/**
 * The invoice's values in the groups of the window (design canvas version 121, board "Rechnung"):
 * the document, its identity, the sender and the recipient. A value the document does not print is
 * shown as such, so a person sees what is missing, not only what was read.
 */
export function valueGroups(
  invoice: InvoiceDetail,
  locale: string,
  chart: Chart | null = null,
): ValueGroup[] {
  const read = new Map(invoice.values.map((value) => [value.field, value]));
  const changes = new Set((invoice.changes ?? []).map((change) => change.field));
  const say = (codes: string[]) => codes.map((code) => doubtText(code, invoice, locale));
  // Where a value the law requires belongs, though the document does not show it (ADR 0062).
  const missing = new Set(invoice.missing ?? []);
  const row = (key: string, label: string, ...fields: string[]): ValueRow => {
    const values = fields.map((field) => read.get(field)).filter((value) => value !== undefined);
    const changed = fields.some((field) => changes.has(field));
    const required = missingOf(
      fields.filter((field) => missing.has(field)),
      fields,
    );
    // A value missing is said by the row's `missing`, from the backend's list of them.
    const stops = [
      ...new Set(values.flatMap((value) => value.stops).filter((code) => code !== REQUIRED)),
    ];
    if (values.length === 0) {
      return {
        key,
        label,
        value: null,
        confidence: null,
        doubts: say(stops),
        notes: [],
        unsure: false,
        missing: required,
        found: false,
        derived: null,
        places: [],
        placeless: NOT_PRINTED(),
        fields,
        changed,
        computed: false,
      };
    }
    const places = joined(values.flatMap((value) => (value.place ? [value.place] : [])));
    return {
      key,
      label,
      value: values.map((value) => value.printed ?? '').join(key === 'servicePeriod' ? ' – ' : ' '),
      // A person's value is no model's guess: no confidence to show (ADR 0045).
      confidence: changed ? null : Math.min(...values.map((value) => value.confidence)),
      doubts: say(stops),
      notes: say([...new Set(values.flatMap(informing))]),
      unsure: values.some(unsure),
      missing: required,
      found: values.every((value) => !!value.place),
      derived: null,
      places,
      placeless:
        places.length > 0
          ? null
          : changed
            ? $localize`Typed by a person: the value has no place on the document.`
            : placeless(values),
      fields,
      changed,
      computed: false,
    };
  };
  // Not printed as values: the model's answer, judged by its confidence alone.
  const judged = (
    key: string,
    label: string,
    field: string,
    shown: (value: InvoiceValue) => string,
  ) => {
    const value = read.get(field);
    // An answer without a value determined nothing: shown as not on the document, never as a "Yes".
    return value?.value
      ? {
          ...row(key, label, field),
          value: shown(value),
          found: false,
          places: [],
          placeless: $localize`This is the analysis's judgement; it is not printed on the document as a value.`,
        }
      : row(key, label, 'none');
  };
  const optional = (key: string, label: string, field: string) =>
    read.has(field) ? [row(key, label, field)] : [];

  const groups: Omit<ValueGroup, 'doubts' | 'notes'>[] = [
    {
      key: 'document',
      label: $localize`:group of values:Document`,
      rows: [
        judged('kind', $localize`Kind`, 'document.kind', (value) => kindLabel(value.value) ?? ''),
        judged(
          'several',
          $localize`One document in the file`,
          'document.severalDocuments',
          (value) => (value.value === 'true' ? $localize`No` : $localize`Yes`),
        ),
      ],
    },
    {
      key: 'identity',
      label: $localize`:group of values:Identity`,
      rows: [
        row('invoiceNumber', $localize`Invoice number`, 'identity.invoiceNumber'),
        row('invoiceDate', $localize`Invoice date`, 'identity.invoiceDate'),
        row('deliveryDate', $localize`Delivery date`, 'identity.deliveryDate'),
        row(
          'servicePeriod',
          $localize`Service period`,
          'identity.servicePeriodStart',
          'identity.servicePeriodEnd',
        ),
        service(invoice, locale, read),
        row('customerNumber', $localize`Customer number`, 'identity.customerNumber'),
        row('orderNumber', $localize`Order number`, 'identity.orderNumber'),
        ...optional(
          'correctedInvoiceNumber',
          $localize`Corrected invoice`,
          'identity.correctedInvoiceNumber',
        ),
        ...optional(
          'serviceDateNote',
          $localize`Note on the service date`,
          'identity.serviceDateNote',
        ),
        {
          ...row('supply', $localize`Supply`, 'supply.description'),
          derived: read.has('supply.description')
            ? $localize`In short, as on the document: for the statement of the supply an invoice must make (§ 14 Abs. 4 Nr. 5 UStG)`
            : null,
        },
      ],
    },
    {
      key: 'sender',
      label: $localize`:group of values:Sender`,
      rows: [
        row('senderName', $localize`Name`, 'sender.name'),
        row('senderStreet', $localize`Street`, 'sender.street'),
        row('senderPlace', $localize`Postcode and city`, 'sender.postcode', 'sender.city'),
        row('senderCountry', $localize`Country`, 'sender.country'),
        ...eitherOf(
          row('senderVatId', $localize`VAT ID`, 'sender.vatId'),
          row('senderTaxNumber', $localize`Tax number`, 'sender.taxNumber'),
        ),
      ],
    },
    {
      key: 'recipient',
      label: $localize`:group of values:Recipient`,
      rows: [
        row('recipientName', $localize`Name`, 'recipient.name'),
        row('recipientStreet', $localize`Street`, 'recipient.street'),
        row('recipientPlace', $localize`Postcode and city`, 'recipient.postcode', 'recipient.city'),
        ...optional('recipientCountry', $localize`Country`, 'recipient.country'),
        row('recipientVatId', $localize`VAT ID`, 'recipient.vatId'),
      ],
    },
    ...amountGroups(invoice, locale, row, say),
  ];
  const positions = positionsGroup(invoice, locale, say, chart);
  if (positions) {
    groups.push(positions);
  }
  return groups.map((group) => ({
    ...group,
    doubts: group.rows.filter(listed).length,
    notes: group.rows.filter((each) => each.notes.length > 0 || each.unsure).length,
  }));
}

/** When the service was provided, as the rules found it: a value of its own, derived, not read. */
function service(
  invoice: InvoiceDetail,
  locale: string,
  read: Map<string, InvoiceValue>,
): ValueRow {
  const found = invoice.service;
  const value = !found
    ? null
    : found.date
      ? calendarDay(found.date, locale)
      : found.from && found.to
        ? `${calendarDay(found.from, locale)} – ${calendarDay(found.to, locale)}`
        : null;
  // Shown where it came from: the delivery date, the period, or the note on the document.
  const sources: Record<string, string[]> = {
    DELIVERY_DATE: ['identity.deliveryDate'],
    PERIOD: ['identity.servicePeriodStart', 'identity.servicePeriodEnd'],
    NOTE_SAYS_INVOICE_DATE: ['identity.serviceDateNote', 'identity.invoiceDate'],
  };
  const from = (sources[found?.rule ?? ''] ?? []).flatMap((field) => {
    const value = read.get(field);
    return value ? [value] : [];
  });
  const places = joined(from.flatMap((value) => (value.place ? [value.place] : [])));
  return {
    key: 'service',
    label: $localize`Service provided`,
    value,
    confidence: null,
    doubts: [],
    notes: [],
    unsure: false,
    missing: null,
    found: false,
    derived: value === null ? null : ruleText(found?.rule),
    places,
    placeless: places.length > 0 ? null : value === null ? NOT_PRINTED() : placeless(from),
    // Derived by a rule, so not changed itself: a person changes what it is derived from.
    fields: [],
    changed: false,
    computed: false,
  };
}

/** The fields that hold a day, typed as digits or picked from a calendar (#419). */
export const DATE_FIELDS: ReadonlySet<string> = new Set([
  'identity.invoiceDate',
  'identity.deliveryDate',
  'identity.servicePeriodStart',
  'identity.servicePeriodEnd',
  'payment.dueDate',
  'payment.discountDate',
]);

/** For a period's end, its start as it stands, so the calendar shades the days between. */
export function periodStart(
  field: string,
  texts: Record<string, string | undefined>,
): string | null {
  return field === 'identity.servicePeriodEnd'
    ? (texts['identity.servicePeriodStart'] ?? null)
    : null;
}

/** What a choice or a rate shows for a value the document does not print. */
export const notOnTheDocument = () => $localize`not on the document`;

/** A field a person can change, as the form of its group shows it. */
export interface EditField {
  field: string;
  label: string;
  /** As printed or as a person last gave it; empty when it is not on the document. */
  text: string;
  /** Where it stands, for the mark with its number on the page; none for a value not found. */
  places: Place[];
  /** For a choice, such as the payment method: its options, the first for none; typed otherwise. */
  options?: { value: string; label: string }[];
  /** A VAT rate: chosen among German VAT's, or another typed beside them (#526). */
  rate?: true;
  /** An amount: a number in the German format, the invoice's currency beside it (#527). */
  amount?: true;
  /** The invoice's currency, chosen once for all its amounts (#527). */
  currency?: true;
  /** A number in days or in percent, its unit shown beside it, as an amount's currency is. */
  unit?: 'days' | 'percent';
  /**
   * As the document printed it: for an amount, said where the number now differs; for the currency,
   * only when printed on its own.
   */
  printed?: string;
}

/** The currencies offered, the euro first (ISO 4217). */
export const CURRENCIES: [string, () => string][] = [
  ['EUR', () => $localize`Euro`],
  ['CHF', () => $localize`Swiss franc`],
  ['GBP', () => $localize`Pound sterling`],
  ['USD', () => $localize`US dollar`],
  ['CZK', () => $localize`Czech koruna`],
  ['DKK', () => $localize`Danish krone`],
  ['NOK', () => $localize`Norwegian krone`],
  ['PLN', () => $localize`Polish złoty`],
  ['SEK', () => $localize`Swedish krona`],
  ['HUF', () => $localize`Hungarian forint`],
];

// The signs and codes of the currencies offered, as an amount is printed with them.
const CURRENCY_MARKS = new RegExp(
  `[€$£]|\\b(?:${CURRENCIES.map(([code]) => code).join('|')})\\b`,
  'g',
);

/** An amount's currency as said, "in Euro", for the screen reader its sign beside the field hides. */
export function inCurrency(code: string): string {
  const name = CURRENCIES.find(([each]) => each === code)?.[1]() ?? code;
  return $localize`in ${name}:currency:`;
}

/** The sign an amount's currency is shown with beside it: "€" for EUR, the code for the others. */
export function currencySign(code: string): string {
  return { EUR: '€', GBP: '£', USD: '$' }[code] ?? code;
}

/** The number of a printed amount, its currency left out: "1.234,56 €" is "1.234,56". */
export function amountNumber(printed: string): string {
  return printed
    .replace(CURRENCY_MARKS, '')
    .replace(/[\s\u00a0\u202f]+/g, ' ')
    .trim();
}

/** What a number of days or a percent typed that is none is told. */
export function unitError(unit: 'days' | 'percent'): string {
  return unit === 'days'
    ? $localize`Please give the days as a whole number, such as 14.`
    : $localize`Please give the percent as a number, such as 2 or 2,5.`;
}

/** Whether a number of days or a percent as typed is one: blank is none. */
export function isUnitNumber(text: string, unit: 'days' | 'percent'): boolean {
  const plain = text.trim();
  return !plain || (unit === 'days' ? /^\d{1,3}$/ : /^\d{1,2}(?:,\d{1,2})?$/).test(plain);
}

/** What an amount typed that is no number is told, wherever it is typed. */
export const amountError = () => $localize`Please give the amount as a number, such as 1.234,56.`;

/** The unit shown beside a number in days or in percent. */
export function unitSign(unit: 'days' | 'percent'): string {
  return unit === 'days' ? $localize`:unit beside a number of days:days` : '%';
}

/** A number's unit as said, "in days", for the screen reader its sign beside the field hides. */
export function inUnit(unit: 'days' | 'percent'): string {
  return unit === 'days' ? $localize`in days` : $localize`in percent`;
}

/** Whether an amount as typed is one: blank is none, or a number in the German format, "1.234,56". */
export function isAmount(text: string): boolean {
  const plain = text.replace(/[\s\u00a0\u202f]/g, '');
  return !plain || /^-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?$/.test(plain);
}

// Rows that show two fields: each gets a label of its own in the form.
const PART_LABELS: Record<string, () => string> = {
  'identity.servicePeriodStart': () => $localize`Service period: start`,
  'identity.servicePeriodEnd': () => $localize`Service period: end`,
  'sender.postcode': () => $localize`Postcode`,
  'sender.city': () => $localize`City`,
  'recipient.postcode': () => $localize`Postcode`,
  'recipient.city': () => $localize`City`,
};

/**
 * The fields of a group a person can change (ADR 0045): the values call A reads, each on its own,
 * not what the gate decided by and not what a rule derived.
 */
export function editFields(group: ValueGroup, invoice: InvoiceDetail): EditField[] {
  if (group.key === 'document') {
    return [];
  }
  const read = new Map(invoice.values.map((value) => [value.field, value]));
  const field = (name: string, label: string): EditField => {
    const value = read.get(name);
    return {
      field: name,
      label,
      text: value?.printed ?? '',
      places: value?.place ? [value.place] : [],
    };
  };
  const picked = (
    name: string,
    label: string,
    options: string[],
    say: (value: string) => string,
    // What it stands at when nothing says: none for most, open for whether paid, as the backend takes it.
    unset: string | null = null,
  ) => ({
    ...field(name, label),
    // A choice is given as its option, not as the text it rests on (ADR 0050).
    text: read.get(name)?.value ?? unset ?? '',
    options: [
      ...(unset === null ? [{ value: '', label: notOnTheDocument() }] : []),
      ...options.map((value) => ({ value, label: say(value) })),
    ],
  });
  // An amount as a number, in the invoice's currency shown beside it (#527): what was printed stays
  // for the hint, "On the document: 421,30 €".
  const amount = (name: string, label: string): EditField => {
    const printed = read.get(name)?.printed ?? '';
    return { ...field(name, label), text: amountNumber(printed), amount: true, printed };
  };
  // A number of days or a percent, its unit beside it: "30 Tagen" as printed stands as 30, as the
  // analysis read it. One it could not read stays as printed, in a field of its own.
  const inUnits = (each: EditField, unit: 'days' | 'percent'): EditField => {
    const value = read.get(each.field)?.value;
    if (!value && each.text) {
      return each;
    }
    return { ...each, text: (value ?? '').replace('.', ','), unit, printed: each.text };
  };
  // Chosen once for the invoice, as its code (#527): the code the analysis made of the printed sign,
  // or of the total's sign where none was printed on its own. None known says so, rather than show
  // the euro as chosen when nothing is.
  const currency = (): EditField => {
    const code = currencyOf(invoice) ?? '';
    return {
      ...field('amounts.currency', $localize`Currency`),
      text: code,
      // Only when printed on its own: else the analysis took it from the amounts' signs.
      printed: read.get('amounts.currency')?.printed ?? undefined,
      options: [
        ...(code ? [] : [{ value: '', label: notOnTheDocument() }]),
        ...(CURRENCIES.some(([each]) => each === code) || !code
          ? []
          : [{ value: code, label: code }]),
        ...CURRENCIES.map(([value, name]) => ({ value, label: `${value} · ${name()}` })),
      ],
      currency: true,
    };
  };
  switch (group.key) {
    case 'amounts': {
      // The rates read, and one more to add up to the three of German VAT; what a rule computed is
      // not typed: it follows.
      const rates = indices(invoice, 'amounts.rates');
      // As many as the backend takes: the three of German VAT, or more where more were read.
      const count = Math.max(RATES, rates.length);
      return [
        ...Array.from({ length: count }, (_, index) => {
          const number = index + 1;
          return [
            {
              ...field(`amounts.rates[${index}].rate`, $localize`Rate ${number}:number:: VAT rate`),
              rate: true as const,
            },
            amount(`amounts.rates[${index}].net`, $localize`Rate ${number}:number:: net amount`),
            amount(`amounts.rates[${index}].tax`, $localize`Rate ${number}:number:: VAT`),
          ];
        }).flat(),
        amount('amounts.net', $localize`Net total`),
        amount('amounts.tax', $localize`VAT total`),
        amount('amounts.gross', $localize`Gross total`),
        ...indices(invoice, 'amounts.advances').flatMap((index) => {
          const number = index + 1;
          return [
            amount(
              `amounts.advances[${index}].net`,
              $localize`Advance payment ${number}:number:: net amount`,
            ),
            amount(
              `amounts.advances[${index}].tax`,
              $localize`Advance payment ${number}:number:: VAT`,
            ),
            amount(
              `amounts.advances[${index}].gross`,
              $localize`Advance payment ${number}:number:: gross amount`,
            ),
          ];
        }),
        amount('amounts.payable', $localize`Amount payable`),
        currency(),
      ];
    }
    case 'payment': {
      // As the row says it: a negative invoice is refunded, not paid.
      return [
        field('payment.dueDate', refund(invoice) ? $localize`Refund by` : $localize`Due on`),
        inUnits(field('payment.dueDays', $localize`Payment term in days`), 'days'),
        inUnits(field('payment.discountRate', $localize`Cash discount`), 'percent'),
        field('payment.discountDate', $localize`Cash discount until`),
        inUnits(field('payment.discountDays', $localize`Cash discount in days`), 'days'),
        picked('payment.method', $localize`Payment method`, METHODS, methodLabel),
        picked('payment.paid', $localize`Paid`, PAID, paidLabel, 'OPEN'),
        field('payment.iban', $localize`IBAN`),
        field('payment.bic', $localize`BIC`),
        field('payment.reference', $localize`Payment reference`),
      ];
    }
    case 'tax':
      // The tax case follows the notes: only they are typed.
      return TAX_NOTES.map(([name, label]) => field(name, label()));
  }
  const shown = new Set(group.rows.flatMap((row) => row.fields));
  // Shown only when read, but a person may add them when the analysis missed them.
  const missing = (OPTIONAL[group.key] ?? [])
    .filter(([field]) => !shown.has(field))
    .map(([field, label]) => ({ field, label: label(), text: '', places: [] }));
  return [
    ...group.rows.flatMap((row) =>
      row.fields.map((field) => {
        const value = read.get(field);
        return {
          field,
          label: row.fields.length > 1 ? (PART_LABELS[field]?.() ?? row.label) : row.label,
          text: value?.printed ?? '',
          places: value?.place ? [value.place] : [],
        };
      }),
    ),
    ...missing,
  ];
}

// The fields a group shows only when the document prints them (valueGroups' optional rows).
const OPTIONAL: Partial<Record<ValueGroup['key'], [string, () => string][]>> = {
  identity: [
    ['identity.correctedInvoiceNumber', () => $localize`Corrected invoice`],
    ['identity.serviceDateNote', () => $localize`Note on the service date`],
  ],
  recipient: [['recipient.country', () => $localize`Country`]],
};

/** Why a person changed a value, in words (design canvas version 114, "Rechnung"). */
export function reasonLabel(reason: ValueChange.ReasonEnum): string {
  switch (reason) {
    case 'WRONGLY_READ':
      return $localize`:reason for a change:Wrongly read`;
    case 'INCOMPLETELY_READ':
      return $localize`:reason for a change:Incompletely read`;
    case 'CLARIFIED_WITH_SENDER':
      return $localize`:reason for a change:Clarified with the sender`;
    case 'OWN_ENTRY_CORRECTED':
      return $localize`:reason for a change:Own entry corrected`;
    case 'OTHER':
      return $localize`:reason for a change:Other reason`;
  }
}

/**
 * Who changed the group last and why, as the group says it under its heading: "Changed by hand by
 * Anna Neumann · Reason: Wrongly read", or "Entered by hand by Anna Neumann" for values a person
 * entered as the analysis could not read the document (ADR 0049). Null for a group no person
 * changed.
 */
/** Why a person changed a value: the reason chosen, or their own words for another one. */
export function changeReason(change: ValueChange): string | null {
  if (!change.reason) {
    return null;
  }
  return change.reason === 'OTHER' && change.reasonText
    ? change.reasonText
    : reasonLabel(change.reason);
}

export function changeNote(group: ValueGroup, invoice: InvoiceDetail): string | null {
  const fields = new Set(group.rows.flatMap((row) => row.fields));
  // A position removed has no row, yet its removal is the group's change too.
  const ours = (field: string) =>
    fields.has(field) || (group.key === 'positions' && field.startsWith('positions['));
  const latest = (invoice.changes ?? [])
    .filter((change) => ours(change.field))
    // By time, not by text: the API leaves out a fraction of a second that is zero.
    .sort((a, b) => Date.parse(b.changedAt) - Date.parse(a.changedAt))[0];
  if (!latest) {
    return null;
  }
  // As the documents name people: none for an account that no longer exists (ADR 0024).
  const name = personName(latest.changedBy) ?? $localize`:after "changed by":a deleted account`;
  if (latest.enteredByHand) {
    return $localize`Entered by hand by ${name}:name:`;
  }
  const reason = changeReason(latest);
  return reason
    ? $localize`Changed by hand by ${name}:name: · Reason: ${reason}:reason:`
    : $localize`Changed by hand by ${name}:name: · without a reason`;
}

function ruleText(rule: string | undefined): string {
  switch (rule) {
    case 'DELIVERY_DATE':
      return $localize`derived: from the delivery date`;
    case 'PERIOD':
      return $localize`derived: from the service period`;
    case 'NOTE_SAYS_INVOICE_DATE':
      return $localize`derived: the document says the invoice date is the service date`;
    default:
      return $localize`derived`;
  }
}

/** Why a value is to be checked, as agreed on the design canvas (version 113). */
export function doubtText(code: string, invoice: InvoiceDetail, locale: string): string {
  switch (code) {
    case 'LOW_CONFIDENCE':
      return $localize`The analysis is not sure enough here: your organization asks for at least ${invoice.minimumThreshold}:minimum: %.`;
    case 'NOT_ON_THE_DOCUMENT':
      return $localize`This value is not on the document as read: please compare it with the document.`;
    case 'PAGE_WITHOUT_TEXT':
      return $localize`The page is a picture, such as a scan: rechnum cannot find the place on it yet.`;
    case 'AFTER_THE_DOCUMENT_ARRIVED': {
      const day = formatDate(invoice.arrivedAt, 'mediumDate', locale);
      return $localize`The invoice date is after the day the document arrived (${day}:day:).`;
    }
    case REQUIRED:
      return requiredText();
    case 'NOT_A_DATE':
      return $localize`This is not a valid date.`;
    case 'IMPLAUSIBLE_DATE':
      return $localize`The year was probably misread or mistyped.`;
    case 'PERIOD_ENDS_BEFORE_IT_STARTS':
      return $localize`The period ends before it starts.`;
    case 'NOT_A_VAT_ID':
      return $localize`A VAT ID is not built like this.`;
    case 'VAT_ID_CHECK_DIGIT':
      return $localize`The check digit of this VAT ID does not fit: please compare it with the document.`;
    case 'VAT_ID_OF_UNKNOWN_COUNTRY':
      return $localize`rechnum cannot check VAT IDs of this country yet.`;
    case 'NOT_A_TAX_NUMBER':
      return $localize`A German tax number is not built like this.`;
    case 'UNKNOWN_COUNTRY':
      return $localize`rechnum does not know this country by this name.`;
    case 'RATE_AND_TAX_DO_NOT_FIT':
      return $localize`The VAT does not fit the rate and the net amount: one of them is misread or miscalculated.`;
    case 'RATES_DO_NOT_ADD_UP':
      return $localize`The rates do not add up to this total: one of them is misread or miscalculated.`;
    case 'NET_AND_TAX_ARE_NOT_GROSS':
      return $localize`Net total and VAT do not add up to the gross total: one of them is misread or miscalculated.`;
    case 'ADVANCES_DO_NOT_ADD_UP':
      return $localize`The gross total less the advance payments is not the amount payable.`;
    case 'SEVERAL_CURRENCIES':
      return $localize`The amounts are printed in more than one currency.`;
    case 'NEGATIVE_ON_AN_INVOICE':
      return $localize`The totals are negative, though the document is neither a correction nor a credit note.`;
    case 'UNKNOWN_RATE':
      return $localize`German VAT has no such rate: please compare it with the document.`;
    case 'DUE_BEFORE_THE_INVOICE_DATE':
      return $localize`The invoice is due before its own date.`;
    case 'DISCOUNT_AFTER_THE_DUE_DATE':
      return $localize`The cash discount runs past the due date.`;
    case 'NOT_AN_AMOUNT':
      return $localize`This is not an amount rechnum can read.`;
    case 'AMBIGUOUS_AMOUNT':
      return $localize`This amount can be read in two ways: please compare it with the document.`;
    case 'NOT_A_RATE':
      return $localize`This is not a rate rechnum can read.`;
    case 'AMBIGUOUS_CURRENCY':
      return $localize`This sign stands for more than one currency: please compare it with the document.`;
    case 'UNKNOWN_CURRENCY':
      return $localize`rechnum does not know this currency.`;
    case 'NOT_DAYS':
      return $localize`This is not a number of days rechnum can read.`;
    case 'WORKING_DAYS':
      return $localize`The days are working days: rechnum does not count them into a date.`;
    case 'NOT_AN_IBAN':
      return $localize`An IBAN is not built like this.`;
    case 'IBAN_CHECK_DIGITS':
      return $localize`The check digits of this IBAN do not fit: please compare it with the document before you pay.`;
    case 'NOT_A_BIC':
      return $localize`A BIC is not built like this.`;
    case 'NOT_A_NUMBER':
      return $localize`This is not a number rechnum can read.`;
    case 'AMBIGUOUS_NUMBER':
      return $localize`This number can be read in two ways: please compare it with the document.`;
    case 'POSITIONS_DO_NOT_ADD_UP':
      return $localize`The positions do not make the invoice's amounts: a line may be missing or misread.`;
    case 'POSITIONS_CUT_OFF':
      return $localize`The document prints more positions than the analysis could read.`;
    case 'POSITION_WITHOUT_AMOUNT':
      return $localize`A position has no amount, so their sum cannot be checked.`;
    case 'NO_ACCOUNT':
      return $localize`No proposed account fits: please choose one.`;
    case 'OUTSIDE_CANDIDATES':
      return $localize`The analysis chose an account it was not offered: please compare it with the proposals.`;
    case 'NOT_IN_CHART':
      return $localize`Your chart of accounts has no such account to use: please choose another.`;
    case 'KEY_TAX_CASE_UNCLEAR':
      return $localize`The tax case is unclear, so no booking key is set.`;
    case 'KEY_REVERSE_CHARGE_KIND':
      return $localize`Reverse charge from a sender in Germany: the general key is set; please choose the kind of service.`;
    case 'KEY_RATE_ASSUMED':
      return $localize`The invoice prints no German rate: the key assumes 19 %.`;
    case 'KEY_NOT_DERIVED':
      return $localize`No booking key follows from the rate: please choose one.`;
    case 'KEY_AUTOMATIC_WITHOUT_INPUT_TAX':
      return $localize`An automatic account claims input tax, which this invoice does not have.`;
    case 'KEY_SMALL_BUSINESS':
      return $localize`Your company is a small business (§ 19 UStG) and deducts no input tax: please check the booking key and the account.`;
    case 'KEY_DOES_NOT_FIT':
      return $localize`The booking key does not fit the tax case of the invoice.`;
    default:
      // A reason the app does not know yet still says that the value is to be checked.
      return $localize`Please check this value.`;
  }
}

/**
 * A field of an invoice as the window names it, such as "Identity · Invoice number" or "Position 4 ·
 * Quantity", for where only the field is known, as in the audit log. A field the window does not
 * show keeps its own name.
 */
export function fieldName(field: string, locale: string): string {
  const key = `${locale} ${field}`;
  let name = FIELD_NAMES.get(key);
  if (name === undefined) {
    name = nameOf(field, locale);
    FIELD_NAMES.set(key, name);
  }
  return name;
}

// Each name built once per locale and field: building it lays out all of the window's groups.
const FIELD_NAMES = new Map<string, string>();

function nameOf(field: string, locale: string): string {
  const position = /^positions\[(\d+)]\.(\w+)$/.exec(field);
  if (position) {
    return `${$localize`Position ${Number(position[1]) + 1}:number:`} · ${partLabel(position[2])}`;
  }
  // The window's groups for an invoice with this one value: the row that shows it names it.
  const one: InvoiceDetail = {
    id: '',
    documentId: '',
    fileName: '',
    arrivedAt: '1970-01-01T00:00:00Z',
    status: 'ANALYSED',
    averageConfidence: 100,
    averageThreshold: 0,
    minimumThreshold: 0,
    values: [{ field, printed: '', value: '', confidence: 100, doubts: [], stops: [] }],
    changes: [],
    computed: [],
    accountAssignment: 'NONE',
    accounts: [],
    openDoubts: [],
    missing: [],
    enteredByHand: false,
  };
  for (const group of valueGroups(one, locale)) {
    const row = group.rows.find((each) => each.fields.includes(field));
    if (row) {
      return `${group.label} · ${row.label}`;
    }
  }
  return field;
}
