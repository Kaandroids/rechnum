import { formatDate } from '@angular/common';
import { InvoiceDetail, InvoiceValue, Place } from '../api';
import { calendarDay, kindLabel } from './invoice-format';

const NOT_PRINTED = () => $localize`This value is not printed on the document.`;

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

/** A value as the window shows it. */
export interface ValueRow {
  key: string;
  label: string;
  /** As printed; null when the document does not print it. */
  value: string | null;
  /** The model's own, in percent; null for what is not printed or derived. */
  confidence: number | null;
  /** Why the value is to be checked, each in words; empty if it is not. */
  doubts: string[];
  /** Found on the document: the evidence that it is printed. */
  found: boolean;
  /** How a derived value came about, such as from the delivery date; null for a value read. */
  derived: string | null;
  /** Where it stands on the document; for a derived value, where what it came from stands. */
  places: Place[];
  /** Why there is no place to show, in words; null when there is one. */
  placeless: string | null;
}

export interface ValueGroup {
  key: 'document' | 'identity' | 'sender' | 'recipient';
  label: string;
  rows: ValueRow[];
  /** How many of its values are to be checked, shown while the group is closed. */
  doubts: number;
}

/**
 * The invoice's values in the groups of the window (design canvas version 121, board "Rechnung"):
 * the document, its identity, the sender and the recipient. A value the document does not print is
 * shown as such, so a person sees what is missing, not only what was read.
 */
export function valueGroups(invoice: InvoiceDetail, locale: string): ValueGroup[] {
  const read = new Map(invoice.values.map((value) => [value.field, value]));
  const say = (codes: string[]) => codes.map((code) => doubtText(code, invoice, locale));
  const row = (key: string, label: string, ...fields: string[]): ValueRow => {
    const values = fields.map((field) => read.get(field)).filter((value) => value !== undefined);
    if (values.length === 0) {
      return {
        key,
        label,
        value: null,
        confidence: null,
        doubts: [],
        found: false,
        derived: null,
        places: [],
        placeless: NOT_PRINTED(),
      };
    }
    const places = joined(values.flatMap((value) => (value.place ? [value.place] : [])));
    return {
      key,
      label,
      value: values.map((value) => value.printed ?? '').join(key === 'servicePeriod' ? ' – ' : ' '),
      confidence: Math.min(...values.map((value) => value.confidence)),
      doubts: say([...new Set(values.flatMap((value) => value.doubts))]),
      found: values.every((value) => !!value.place),
      derived: null,
      places,
      placeless: places.length > 0 ? null : placeless(values),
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

  const groups: Omit<ValueGroup, 'doubts'>[] = [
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
        row('senderVatId', $localize`VAT ID`, 'sender.vatId'),
        row('senderTaxNumber', $localize`Tax number`, 'sender.taxNumber'),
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
  ];
  return groups.map((group) => ({
    ...group,
    doubts: group.rows.filter((each) => each.doubts.length > 0).length,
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
    found: false,
    derived: value === null ? null : ruleText(found?.rule),
    places,
    placeless: places.length > 0 ? null : value === null ? NOT_PRINTED() : placeless(from),
  };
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
    default:
      // A reason the app does not know yet still says that the value is to be checked.
      return $localize`Please check this value.`;
  }
}
