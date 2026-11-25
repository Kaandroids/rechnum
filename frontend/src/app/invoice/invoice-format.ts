import { formatDate } from '@angular/common';

/**
 * A calendar day as the API gives it (`2026-11-16`), in the user's language. Angular reads a day
 * without a time as that day in the user's own time zone, so no time zone moves it to the day before.
 */
export function calendarDay(day: string, locale: string): string {
  return formatDate(day, 'mediumDate', locale);
}

/**
 * An amount in its currency, in the user's language; one whose currency was not read as the number
 * alone, never in a currency guessed. A code the browser does not know follows the number.
 */
export function money(value: number, currency: string | null | undefined, locale: string): string {
  const number = () => new Intl.NumberFormat(locale, { minimumFractionDigits: 2 }).format(value);
  if (!currency) {
    return number();
  }
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(value);
  } catch {
    return `${number()} ${currency}`;
  }
}

/**
 * The kind of a document as people read it, for the kinds call A gives (ADR 0039). One the app does
 * not know yet is shown as it comes, rather than as nothing.
 */
export function kindLabel(kind: string | null | undefined): string | null {
  switch (kind) {
    case null:
    case undefined:
      return null;
    case 'RECHNUNG':
      return $localize`:kind of document:Invoice`;
    case 'ABSCHLAGSRECHNUNG':
      return $localize`:kind of document:Partial invoice`;
    case 'SCHLUSSRECHNUNG':
      return $localize`:kind of document:Final invoice`;
    case 'ANZAHLUNGSRECHNUNG':
      return $localize`:kind of document:Advance payment invoice`;
    case 'RECHNUNGSKORREKTUR':
      return $localize`:kind of document:Corrective invoice`;
    case 'GUTSCHRIFT':
      return $localize`:kind of document:Credit note`;
    case 'QUITTUNG':
      return $localize`:kind of document:Receipt`;
    case 'MAHNUNG':
      return $localize`:kind of document:Reminder`;
    case 'ANGEBOT':
      return $localize`:kind of document:Quotation`;
    case 'AUFTRAGSBESTAETIGUNG':
      return $localize`:kind of document:Order confirmation`;
    case 'LIEFERSCHEIN':
      return $localize`:kind of document:Delivery note`;
    case 'PROFORMA':
      return $localize`:kind of document:Pro forma invoice`;
    case 'SONSTIGES':
      return $localize`:kind of document:other document`;
    default:
      return kind;
  }
}
