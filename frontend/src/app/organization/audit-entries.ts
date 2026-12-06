import { AuditLogEntry, AuditSubject, InvoiceDetail, ValueChange } from '../api';
import { fileSize } from '../document/document-format';
import { fieldName, reasonLabel } from '../invoice/invoice-values';

/**
 * A sentence after the actor's name, in its parts around the thing it is about, which the list sets
 * in bold; none for a sentence about nothing in particular.
 */
export interface Sentence {
  before: string;
  subject: string | null;
  after: string;
}

/**
 * Where the subject stands in a sentence, wherever its translation puts it: a character no name or
 * number has, so the sentence is split there and not where the subject's text first occurs.
 */
const SUBJECT = '\uE000';

/** What rechnum does by itself with a document someone uploaded. */
const INTAKE_STEPS = new Set(['document.analysed', 'invoice.created', 'invoice.accounts_assigned']);

/** Uploads further apart than this were not taken in together. */
const TOGETHER_MS = 10 * 60 * 1000;

/** A line of the list: one entry, or the intake of several documents at once. */
export type Line =
  | { kind: 'entry'; entry: AuditLogEntry }
  | { kind: 'bundle'; key: string; upload: AuditLogEntry; entries: AuditLogEntry[] };

/**
 * Done by rechnum itself, such as the analysis and the account assignment: no person signed in, and
 * nobody was invited either. Only declining an invitation is done without an account by a person.
 */
export function bySystem(entry: AuditLogEntry): boolean {
  return !entry.actor && entry.action !== 'invitation.declined';
}

/**
 * An invoice by its sender and number, as the invoice window's head names it. What an entry is
 * about is read live when the page is read, never kept in the log (GDPR): none for an invoice gone
 * with its document.
 */
export function invoiceTitle(about: AuditSubject | undefined): string | null {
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
  return entry.about?.fileName ?? (typeof recorded === 'string' ? recorded : null);
}

function quoted(name: string): string {
  return $localize`“${name}:name:”`;
}

/**
 * The positions an entry recorded, by their number on the invoice: those whose account or booking
 * key it changed, and those a person confirmed, keeping both as they were. Other recorded fields,
 * such as the analysis's confidence or who chose, say nothing of what is booked.
 */
function positions(entry: AuditLogEntry): {
  changed: number[];
  confirmed: number[];
  keysOnly: boolean;
} {
  const before = (entry.oldValue ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const after = (entry.newValue ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const places = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((place) => /^\d+$/.test(place))
    .sort((a, b) => Number(a) - Number(b));
  const same = (place: string, part: string) => before[place]?.[part] === after[place]?.[part];
  const changed = places.filter((place) => !same(place, 'account') || !same(place, 'bookingKey'));
  const confirmed = places.filter(
    (place) =>
      !changed.includes(place) && JSON.stringify(before[place]) !== JSON.stringify(after[place]),
  );
  return {
    changed: changed.map(Number),
    confirmed: confirmed.map(Number),
    keysOnly: changed.every((place) => same(place, 'account')),
  };
}

/** What a document or invoice entry says happened; null for the others, which the page words itself. */
export function bookkeepingSentence(entry: AuditLogEntry, locale: string): Sentence | null {
  const file = fileOf(entry);
  const document = file ? quoted(file) : $localize`a deleted document`;
  // Gone with its document: named as such, where its sender and number would stand.
  const invoice =
    invoiceTitle(entry.about) ?? $localize`:an invoice no longer there:(deleted since)`;
  const of = (text: string, subject: string): Sentence => {
    const [before, after] = text.split(SUBJECT);
    return after === undefined
      ? { before: text, subject: null, after: '' }
      : { before, subject, after };
  };
  switch (entry.action) {
    case 'document.uploaded':
      return entry.newValue?.['duplicateOf']
        ? of(
            $localize`uploaded ${SUBJECT}:document:, possibly a copy of an earlier upload.`,
            document,
          )
        : of($localize`uploaded ${SUBJECT}:document:.`, document);
    case 'document.analysed':
      return of($localize`read ${SUBJECT}:document:.`, document);
    case 'document.kept':
      return of($localize`kept ${SUBJECT}:document: as a document of its own.`, document);
    case 'document.discarded':
      return of($localize`put ${SUBJECT}:document: in the trash.`, document);
    case 'document.restored':
      return of($localize`restored ${SUBJECT}:document: from the trash.`, document);
    case 'document.deleted':
      return of($localize`deleted ${SUBJECT}:document: for good.`, document);
    case 'document.doubt_cleared':
      return of(
        $localize`cleared the note on ${SUBJECT}:document:, as the original was deleted.`,
        document,
      );
    case 'document.analysis_retried':
      return of($localize`had ${SUBJECT}:document: read again.`, document);
    case 'document.taken_as_invoice':
      return of($localize`took ${SUBJECT}:document: as an invoice.`, document);
    case 'invoice.created':
      return of($localize`made the invoice ${SUBJECT}:invoice:.`, invoice);
    case 'invoice.analysed_again':
      return of(
        $localize`updated the invoice ${SUBJECT}:invoice: after reading it again.`,
        invoice,
      );
    case 'invoice.values_changed': {
      const changed = entry.newValue?.['changed'];
      const fields = Array.isArray(changed) ? changed.map(String) : [];
      if (fields.length === 1) {
        return of(
          $localize`changed ${fieldName(fields[0], locale)}:field: of the invoice ${SUBJECT}:invoice:.`,
          invoice,
        );
      }
      return of(
        $localize`changed ${fields.length}:count: values of the invoice ${SUBJECT}:invoice:.`,
        invoice,
      );
    }
    case 'invoice.accounts_assigned':
      return of($localize`assigned accounts to the positions of ${SUBJECT}:invoice:.`, invoice);
    case 'invoice.accounts_assigned_again':
      return of($localize`had the accounts of ${SUBJECT}:invoice: assigned again.`, invoice);
    case 'invoice.account_chosen': {
      const { changed, confirmed, keysOnly } = positions(entry);
      if (changed.length === 0 && confirmed.length === 1) {
        return of(
          $localize`confirmed the account of position ${confirmed[0] + 1}:position: of ${SUBJECT}:invoice:.`,
          invoice,
        );
      }
      if (changed.length === 1 && confirmed.length === 0) {
        const position = changed[0] + 1;
        return keysOnly
          ? of(
              $localize`chose the booking key of position ${position}:position: of ${SUBJECT}:invoice:.`,
              invoice,
            )
          : of(
              $localize`chose the account of position ${position}:position: of ${SUBJECT}:invoice:.`,
              invoice,
            );
      }
      return of($localize`chose accounts of the positions of ${SUBJECT}:invoice:.`, invoice);
    }
    case 'invoice.checked':
      return of($localize`marked the invoice ${SUBJECT}:invoice: as checked.`, invoice);
    case 'invoice.check_withdrawn':
      return of($localize`took back the check of the invoice ${SUBJECT}:invoice:.`, invoice);
    case 'invoice.continued': {
      // Each doubt confirmed counts, as the invoice counts them (ADR 0061).
      const count = confirmedDoubts(entry).length;
      return count === 1
        ? of($localize`continued the invoice ${SUBJECT}:invoice: despite 1 doubt.`, invoice)
        : of(
            $localize`continued the invoice ${SUBJECT}:invoice: despite ${count}:count: doubts.`,
            invoice,
          );
    }
    default:
      return null;
  }
}

/** Rare and with consequences: set apart in the list, so they are not lost among the routine. */
export function weighty(entry: AuditLogEntry): boolean {
  return [
    'document.deleted',
    'invoice.check_withdrawn',
    // A person let doubts stand that no correction cleared (ADR 0061).
    'invoice.continued',
    'member.removed',
    'member.role_changed',
    'audit_log.exported',
  ].includes(entry.action);
}

/**
 * The entries as lines: the uploads of one person that follow each other within ten minutes, with
 * what rechnum then did with those documents by itself (read them, made invoices of them, assigned
 * their accounts), as one line where its newest entry is. Each entry stays in it, to be shown one by
 * one; every other entry is a line of its own, in the order of the list.
 */
export function lines(entries: AuditLogEntry[]): Line[] {
  const groups = uploadGroups(entries);
  const bundleOf = new Map<AuditLogEntry, AuditLogEntry[]>();
  for (const uploads of groups) {
    const documents = new Set(uploads.map((upload) => upload.targetId));
    const members = entries.filter(
      (entry) =>
        uploads.includes(entry) ||
        (bySystem(entry) && INTAKE_STEPS.has(entry.action) && documents.has(documentOf(entry))),
    );
    members.forEach((member) => bundleOf.set(member, members));
  }
  const result: Line[] = [];
  for (const entry of entries) {
    const members = bundleOf.get(entry);
    if (!members) {
      result.push({ kind: 'entry', entry });
    } else if (members[0] === entry) {
      // The list is newest first: the earliest upload began it. Keyed by its newest entry, which
      // stays when an older page brings more of it, so an unfolded bundle stays unfolded.
      const upload = members.filter((each) => each.action === 'document.uploaded').at(-1)!;
      result.push({ kind: 'bundle', key: `bundle-${entry.position}`, upload, entries: members });
    }
  }
  return result;
}

/**
 * The uploads taken in together, two or more each: one person's, each within ten minutes of the
 * one before. People are told apart by their account; a deleted one has no address, nor can its
 * uploads be told from another deleted account's, so each of them is a person of its own.
 */
function uploadGroups(entries: AuditLogEntry[]): AuditLogEntry[][] {
  const groups: AuditLogEntry[][] = [];
  const open = new Map<string, AuditLogEntry[]>();
  for (const entry of entries) {
    const person = entry.actor?.userId;
    if (entry.action !== 'document.uploaded' || !entry.targetId || !person) {
      continue;
    }
    const group = open.get(person);
    const later = group?.at(-1);
    if (
      group &&
      later &&
      Date.parse(later.occurredAt) - Date.parse(entry.occurredAt) <= TOGETHER_MS
    ) {
      group.push(entry);
    } else {
      const started = [entry];
      groups.push(started);
      open.set(person, started);
    }
  }
  return groups.filter((group) => group.length >= 2);
}

/** The document an entry of the intake is about: its target, or for an invoice its document. */
function documentOf(entry: AuditLogEntry): string | null {
  return (entry.action.startsWith('invoice.') ? entry.about?.documentId : entry.targetId) ?? null;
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
      said.push(...reasonSaid(after));
      if (before['status'] !== after['status'] && typeof after['status'] === 'string') {
        said.push(
          $localize`Status of the invoice: ${statusText(String(before['status']))}:before: → ${statusText(after['status'])}:after:`,
        );
      }
      return said;
    }
    case 'invoice.continued': {
      // The values by name, each once though it had several doubts; the note only as its hash
      // (ADR 0042): its words may name people, and are kept with the invoice.
      const fields = [...new Set(confirmedDoubts(entry).map((doubt) => doubt.field))];
      const said = [
        $localize`Confirmed as on the document: ${fields.map((field) => fieldName(field, locale)).join(', ')}:fields:`,
      ];
      if (typeof after['noteHash'] === 'string') {
        said.push($localize`Note: kept as a fingerprint`);
      }
      return said;
    }
    case 'invoice.created':
    case 'invoice.analysed_again':
      return typeof after['status'] === 'string'
        ? [$localize`Status of the invoice: ${statusText(after['status'])}:status:`]
        : [];
    case 'invoice.account_chosen':
    case 'invoice.accounts_assigned': {
      const { changed, confirmed } = positions(entry);
      // A run of the analysis records every position; only what it booked differently is news.
      const kept = entry.action === 'invoice.account_chosen' ? confirmed : [];
      return [...changed, ...kept]
        .sort((a, b) => a - b)
        .map((place) => {
          const was = (before[String(place)] ?? {}) as Record<string, unknown>;
          const is = (after[String(place)] ?? {}) as Record<string, unknown>;
          const position = $localize`Position ${place + 1}:position:`;
          if (kept.includes(place)) {
            return `${position}: ${$localize`account ${text(is['account'])}:account: and booking key ${text(is['bookingKey'])}:key: confirmed`}`;
          }
          const account =
            was['account'] === is['account']
              ? $localize`account ${text(is['account'])}:account: unchanged`
              : $localize`account ${text(was['account'])}:before: → ${text(is['account'])}:after:`;
          const key =
            was['bookingKey'] === is['bookingKey']
              ? null
              : $localize`booking key ${text(was['bookingKey'])}:before: → ${text(is['bookingKey'])}:after:`;
          return `${position}: ${[account, key].filter((part) => part).join(', ')}`;
        })
        .concat(entry.action === 'invoice.account_chosen' ? reasonSaid(after) : []);
    }
    default:
      return [];
  }
}

// The reason a person gave for a change, as the entry keeps it: their own words only as a hash.
function reasonSaid(after: Record<string, unknown>): string[] {
  if (typeof after['reason'] !== 'string') {
    return [];
  }
  return [
    after['reason'] === 'OTHER'
      ? $localize`Reason: another reason, in the words kept with the invoice`
      : $localize`Reason: ${reasonLabel(after['reason'] as ValueChange.ReasonEnum)}:reason:`,
  ];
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

/** The doubts a continuation confirmed, each with its field (ADR 0061). */
function confirmedDoubts(entry: AuditLogEntry): { field: string; doubt: string }[] {
  const confirmed = entry.newValue?.['confirmed'];
  return Array.isArray(confirmed)
    ? confirmed.map((each: Record<string, unknown>) => ({
        field: String(each['field']),
        doubt: String(each['doubt']),
      }))
    : [];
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
