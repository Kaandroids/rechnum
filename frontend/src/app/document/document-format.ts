import { formatDate, formatNumber } from '@angular/common';
import { DocumentPerson, DocumentSummary } from '../api';
import { displayName } from '../auth/person';
import { UiDialogs } from '../ui';

/** A page with lines: a document, in the inbox and in the upload's list (design canvas, icon 2). */
export const DOCUMENT_ICON = 'M4 1.5h5.5L13 5v9.5H4z M9.5 1.5V5H13 M6 8.5h5 M6 11h3.5';

/** An arrow up from a line: uploading, in the inbox's button and on the upload page. */
export const UPLOAD_ICON = 'M8 11V3.5M5 6.5L8 3.5l3 3M3 12.5h10';

/** In decimal units, as file managers show them: 182 KB, 1.2 MB. */
export function fileSize(bytes: number, locale: string): string {
  if (bytes >= 999_500) {
    return `${formatNumber(bytes / 1e6, locale, '1.0-1')} MB`;
  }
  return `${formatNumber(Math.max(1, Math.round(bytes / 1000)), locale, '1.0-0')} KB`;
}

/**
 * By name, or by email address for a current member without one. None for a member who has left or
 * whose account is deleted (GDPR, the backend's DocumentListing).
 */
export function personName(person: DocumentPerson | undefined): string | null {
  if (!person || (!person.firstName && !person.lastName && !person.email)) {
    return null;
  }
  return displayName({ ...person, email: person.email ?? '' });
}

/**
 * A discarded document is erased once the year after its discarding has ended, as the year is in
 * Germany then (ADR 0031): the last day it is kept.
 */
export function lastDayKept(discardedAt: string, locale: string): string {
  const year = Number(
    new Intl.DateTimeFormat('en', { timeZone: 'Europe/Berlin', year: 'numeric' }).format(
      new Date(discardedAt),
    ),
  );
  // Noon in UTC is the same day in every time zone the date is shown in.
  return formatDate(`${year + 1}-12-31T12:00:00Z`, 'mediumDate', locale, 'UTC');
}

/**
 * Asks before a document is deleted for good. Rechnum cannot tell a voucher from other files, so the
 * member confirms this one is none: vouchers are kept for eight years (§ 147 AO, ADR 0031).
 */
export function confirmDeletion(
  dialogs: UiDialogs,
  document: DocumentSummary,
  locale: string,
  timezone: string | undefined,
): Promise<boolean> {
  const size = fileSize(document.size, locale);
  const checksum = document.sha256.slice(0, 8);
  const detail = document.discardedAt
    ? $localize`${size}:size: · checksum ${checksum}:checksum:… · in the trash since ${formatDate(document.discardedAt, 'mediumDate', locale, timezone)}:date:`
    : $localize`${size}:size: · checksum ${checksum}:checksum:…`;
  return dialogs.confirm({
    title: $localize`Delete for good?`,
    text: $localize`The file cannot be restored afterwards. Invoices and other vouchers must be kept for 8 years: only delete what is no voucher, such as a newsletter or a wrong file.`,
    items: [{ name: document.fileName, detail }],
    note: $localize`The audit log keeps a note that this file existed and that you deleted it.`,
    confirmation: $localize`I confirm: this file is no voucher that must be kept.`,
    action: $localize`Delete for good`,
  });
}

/** In doubt as a possible duplicate, only while not in the trash: a discarded copy is out of the work. */
export function inDoubt(document: DocumentSummary): boolean {
  return document.state === 'NEEDS_ATTENTION' && !document.discardedAt;
}
