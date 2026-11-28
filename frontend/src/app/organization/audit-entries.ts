import { AuditLogEntry, AuditSubject, InvoiceDetail, ValueChange } from '../api';
import { fileSize } from '../document/document-format';
import { fieldName, reasonLabel } from '../invoice/invoice-values';

/**
 * What an entry is about, as the backend reads it when the page is read: the invoice and its
 * document as they are now, never kept in the log (GDPR). None for an entry about neither, or one
 * whose document was deleted for good.
 */
export type About = AuditSubject;

/** A sentence after the actor's name, with the thing it is about, which the list sets in bold. */
export interface Sentence {
  text: string;
  subject: string | null;
}

/** The steps of taking in a document that follow each other by themselves. */
const INTAKE = new Set([
  'document.uploaded',
  'document.analysed',
  'invoice.created',
  'invoice.accounts_assigned',
]);

/** A line of the list: one entry, or the intake of several documents at once. */
export type Line =
  | { kind: 'entry'; entry: AuditLogEntry }
  | { kind: 'bundle'; key: string; upload: AuditLogEntry; entries: AuditLogEntry[] };

export function aboutOf(entry: AuditLogEntry): About | null {
  return entry.about ?? null;
}

/**
 * Done by rechnum itself, such as the analysis and the account assignment: no person signed in, and
 * nobody was invited either. Only declining an invitation is done without an account by a person.
 */
export function bySystem(entry: AuditLogEntry): boolean {
  return !entry.actor && entry.action !== 'invitation.declined';
}

/** An invoice by its sender and number, as the invoice window's head names it. */
export function invoiceTitle(about: About | null): string | null {
  if (!about?.invoiceId) {
    return null;
  }
  const parts = [about.sender, about.number].filter((part) => part);
  return parts.length > 0 ? parts.join(' · ') : $localize`an invoice without a number`;
}

/**
 * The document's file name: as it is now, or as the entry recorded it, which it keeps after the
 * document is deleted for good (GoBD).
 */
function fileOf(entry: AuditLogEntry): string | null {
  const recorded = entry.newValue?.['fileName'] ?? entry.oldValue?.['fileName'];
  return aboutOf(entry)?.fileName ?? (typeof recorded === 'string' ? recorded : null);
}

function quoted(name: string): string {
  return $localize`“${name}:name:”`;
}

/** The positions whose account or key an entry changed, by their number on the invoice. */
function changedPositions(entry: AuditLogEntry): { places: number[]; keysOnly: boolean } {
  const before = (entry.oldValue ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const after = (entry.newValue ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const places = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((place) => /^\d+$/.test(place))
    .filter((place) => JSON.stringify(before[place]) !== JSON.stringify(after[place]))
    .map(Number)
    .sort((a, b) => a - b);
  const keysOnly = places.every(
    (place) => before[place]?.['account'] === after[place]?.['account'],
  );
  return { places, keysOnly };
}

/** What a document or invoice entry says happened; null for the others, which the page words itself. */
export function bookkeepingSentence(entry: AuditLogEntry, locale: string): Sentence | null {
  const file = fileOf(entry);
  const document = file ? quoted(file) : $localize`a deleted document`;
  // Gone with its document: named as such, where its sender and number would stand.
  const invoice =
    invoiceTitle(aboutOf(entry)) ?? $localize`:an invoice no longer there:(deleted since)`;
  const of = (text: string, subject: string): Sentence => ({ text, subject });
  switch (entry.action) {
    case 'document.uploaded':
      return entry.newValue?.['duplicateOf']
        ? of(
            $localize`uploaded ${document}:document:, possibly a copy of an earlier upload.`,
            document,
          )
        : of($localize`uploaded ${document}:document:.`, document);
    case 'document.analysed':
      return of($localize`read ${document}:document:.`, document);
    case 'document.kept':
      return of($localize`kept ${document}:document: as a document of its own.`, document);
    case 'document.discarded':
      return of($localize`put ${document}:document: in the trash.`, document);
    case 'document.restored':
      return of($localize`restored ${document}:document: from the trash.`, document);
    case 'document.deleted':
      return of($localize`deleted ${document}:document: for good.`, document);
    case 'document.doubt_cleared':
      return of(
        $localize`cleared the note on ${document}:document:, as the original was deleted.`,
        document,
      );
    case 'document.analysis_retried':
      return of($localize`had ${document}:document: read again.`, document);
    case 'document.taken_as_invoice':
      return of($localize`took ${document}:document: as an invoice.`, document);
    case 'invoice.created':
      return of($localize`made the invoice ${invoice}:invoice:.`, invoice);
    case 'invoice.analysed_again':
      return of(
        $localize`updated the invoice ${invoice}:invoice: after reading it again.`,
        invoice,
      );
    case 'invoice.values_changed': {
      const changed = entry.newValue?.['changed'];
      const fields = Array.isArray(changed) ? changed.map(String) : [];
      if (fields.length === 1) {
        return of(
          $localize`changed ${fieldName(fields[0], locale)}:field: of the invoice ${invoice}:invoice:.`,
          invoice,
        );
      }
      return of(
        $localize`changed ${fields.length}:count: values of the invoice ${invoice}:invoice:.`,
        invoice,
      );
    }
    case 'invoice.accounts_assigned':
      return of($localize`assigned accounts to the positions of ${invoice}:invoice:.`, invoice);
    case 'invoice.account_chosen': {
      const { places, keysOnly } = changedPositions(entry);
      if (places.length === 1) {
        const position = places[0] + 1;
        return keysOnly
          ? of(
              $localize`chose the booking key of position ${position}:position: of ${invoice}:invoice:.`,
              invoice,
            )
          : of(
              $localize`chose the account of position ${position}:position: of ${invoice}:invoice:.`,
              invoice,
            );
      }
      return of($localize`chose accounts of the positions of ${invoice}:invoice:.`, invoice);
    }
    case 'invoice.checked':
      return of($localize`marked the invoice ${invoice}:invoice: as checked.`, invoice);
    case 'invoice.check_withdrawn':
      return of($localize`took back the check of the invoice ${invoice}:invoice:.`, invoice);
    default:
      return null;
  }
}

/** Rare and with consequences: set apart in the list, so they are not lost among the routine. */
export function weighty(entry: AuditLogEntry): boolean {
  return [
    'document.deleted',
    'invoice.check_withdrawn',
    'member.removed',
    'member.role_changed',
    'audit_log.exported',
  ].includes(entry.action);
}

/**
 * The entries as lines: the steps of taking in documents that one person uploaded together, and
 * that rechnum then read, made invoices of and assigned accounts for, as one line. Each entry stays
 * in it, to be shown one by one.
 */
export function lines(entries: AuditLogEntry[]): Line[] {
  const result: Line[] = [];
  let run: AuditLogEntry[] = [];
  const flush = () => {
    const uploads = run.filter((entry) => entry.action === 'document.uploaded');
    if (uploads.length >= 2) {
      // The list is newest first: the earliest upload began it.
      const upload = uploads.at(-1)!;
      result.push({ kind: 'bundle', key: `bundle-${upload.position}`, upload, entries: run });
    } else {
      run.forEach((entry) => result.push({ kind: 'entry', entry }));
    }
    run = [];
  };
  for (const entry of entries) {
    const first = run.find((each) => each.action === 'document.uploaded');
    // People are told apart by their account: a deleted one has no address, nor can its uploads be
    // told from another deleted account's, so each of them is a person of its own.
    const fits =
      INTAKE.has(entry.action) &&
      (entry.action === 'document.uploaded'
        ? !first || (!!first.actor?.userId && first.actor.userId === entry.actor?.userId)
        : bySystem(entry));
    if (fits) {
      run.push(entry);
    } else {
      flush();
      // Another person's upload may begin a bundle of its own.
      if (entry.action === 'document.uploaded') {
        run.push(entry);
      } else {
        result.push({ kind: 'entry', entry });
      }
    }
  }
  flush();
  return result;
}

/** What rechnum did with the documents of a bundle, such as "5 read · 5 invoices made". */
export function bundleSteps(entries: AuditLogEntry[]): string {
  const count = (action: string) => entries.filter((entry) => entry.action === action).length;
  const read = count('document.analysed');
  const made = count('invoice.created');
  const assigned = count('invoice.accounts_assigned');
  return [
    read > 0 ? $localize`${read}:count: read` : null,
    made > 0 ? $localize`${made}:count: invoices made` : null,
    assigned > 0 ? $localize`accounts assigned for ${assigned}:count:` : null,
  ]
    .filter((part) => part)
    .join(' · ');
}

/**
 * What changed, in plain words, for the entries about documents and invoices; the values
 * themselves are not in the log but with the invoice (GDPR, ADR 0042).
 */
export function statements(entry: AuditLogEntry, locale: string): string[] {
  const after = entry.newValue ?? {};
  const before = entry.oldValue ?? {};
  switch (entry.action) {
    case 'document.uploaded':
    case 'document.deleted': {
      const said = [];
      if (typeof after['fileName'] === 'string') {
        said.push($localize`File: ${after['fileName']}:name:`);
      }
      if (typeof after['size'] === 'number') {
        said.push($localize`Size: ${fileSize(after['size'], locale)}:size:`);
      }
      if (typeof after['sha256'] === 'string') {
        said.push($localize`Checksum of the file (SHA-256): ${after['sha256']}:hash:`);
      }
      return said;
    }
    case 'document.analysed': {
      const said = [];
      if (typeof after['status'] === 'string') {
        said.push($localize`Result: ${statusText(after['status'])}:status:`);
      }
      if (typeof after['model'] === 'string') {
        said.push(
          $localize`Read with ${after['model']}:model:, prompt version ${String(after['promptVersion'] ?? '')}:version:`,
        );
      }
      return said;
    }
    case 'invoice.values_changed': {
      const changed = Array.isArray(after['changed']) ? after['changed'].map(String) : [];
      const said = [
        $localize`Changed: ${changed.map((field) => fieldName(field, locale)).join(', ')}:fields:`,
      ];
      if (typeof after['reason'] === 'string') {
        said.push(
          after['reason'] === 'OTHER'
            ? $localize`Reason: another reason, in the words kept with the invoice`
            : $localize`Reason: ${reasonLabel(after['reason'] as ValueChange.ReasonEnum)}:reason:`,
        );
      }
      if (before['status'] !== after['status'] && typeof after['status'] === 'string') {
        said.push(
          $localize`Status of the invoice: ${statusText(String(before['status']))}:before: → ${statusText(after['status'])}:after:`,
        );
      }
      return said;
    }
    case 'invoice.created':
    case 'invoice.analysed_again':
      return typeof after['status'] === 'string'
        ? [$localize`Status of the invoice: ${statusText(after['status'])}:status:`]
        : [];
    case 'invoice.account_chosen':
    case 'invoice.accounts_assigned':
      return changedPositions(entry).places.map((place) => {
        const was = (before[String(place)] ?? {}) as Record<string, unknown>;
        const is = (after[String(place)] ?? {}) as Record<string, unknown>;
        const account =
          was['account'] === is['account']
            ? $localize`account ${text(is['account'])}:account: unchanged`
            : $localize`account ${text(was['account'])}:before: → ${text(is['account'])}:after:`;
        const key =
          was['bookingKey'] === is['bookingKey']
            ? null
            : $localize`booking key ${text(was['bookingKey'])}:before: → ${text(is['bookingKey'])}:after:`;
        return `${$localize`Position ${place + 1}:position:`}: ${[account, key].filter((part) => part).join(', ')}`;
      });
    default:
      return [];
  }
}

/**
 * Whether an entry records an invoice's values, which the log keeps only as a hash (ADR 0042); an
 * account or a check it records as it is.
 */
export function aboutValues(entry: AuditLogEntry): boolean {
  return ['invoice.created', 'invoice.analysed_again', 'invoice.values_changed'].includes(
    entry.action,
  );
}

function text(value: unknown): string {
  return value === null || value === undefined || value === '' ? $localize`none` : String(value);
}

function statusText(status: string): string {
  switch (status as InvoiceDetail.StatusEnum) {
    case 'ACTION_NEEDED':
      return $localize`Action needed`;
    case 'ANALYSED':
      return $localize`To check`;
    default:
      return status;
  }
}
