import { AuditLogEntry } from '../api';
import {
  bookkeepingSentence,
  Sentence,
  bundleSteps,
  invoiceTitle,
  lines,
  statements,
  weighty,
} from './audit-entries';

function entry(action: string, details: Partial<AuditLogEntry> = {}): AuditLogEntry {
  return {
    position: 1,
    occurredAt: '2026-11-28T12:00:00Z',
    action,
    actor: { userId: 'user-1', email: 'anna@muster.de', deleted: false },
    actorRole: 'OWNER',
    hash: 'a'.repeat(64),
    ...details,
  };
}

const FILE = { newValue: { fileName: 'a.pdf' } };

/** The sentence as it reads, subject and all. */
function read(said: Sentence | null): string | undefined {
  return said ? said.before + (said.subject ?? '') + said.after : undefined;
}
const SYSTEM = { actor: undefined, actorRole: null };

describe('audit entries', () => {
  it('words each step on a document, by the file name it recorded', () => {
    const said = (action: string) => read(bookkeepingSentence(entry(action, FILE), 'en-US'));
    expect(said('document.kept')).toBe('kept “a.pdf” as a document of its own.');
    expect(said('document.discarded')).toBe('put “a.pdf” in the trash.');
    expect(said('document.restored')).toBe('restored “a.pdf” from the trash.');
    expect(said('document.doubt_cleared')).toBe(
      'cleared the note on “a.pdf”, as the original was deleted.',
    );
    expect(said('document.analysis_retried')).toBe('had “a.pdf” read again.');
    expect(said('document.taken_as_invoice')).toBe('took “a.pdf” as an invoice.');
    // Neither the entry nor the backend knows its name any more.
    expect(read(bookkeepingSentence(entry('document.analysed'), 'en-US'))).toBe(
      'read a deleted document.',
    );
    expect(bookkeepingSentence(entry('member.left'), 'en-US')).toBeNull();
  });

  it('names an invoice by what it has of sender and number', () => {
    expect(invoiceTitle(undefined)).toBeNull();
    expect(invoiceTitle({ invoiceId: 'i', number: 'RE-1' })).toBe('RE-1');
    expect(invoiceTitle({ invoiceId: 'i', sender: 'Kaiser' })).toBe('Kaiser');
    expect(invoiceTitle({ invoiceId: 'i' })).toBe('an invoice without a number');
    expect(
      read(
        bookkeepingSentence(
          entry('invoice.analysed_again', { about: { invoiceId: 'i' } }),
          'en-US',
        ),
      ),
    ).toBe('updated the invoice an invoice without a number after reading it again.');
    // A person asked for its accounts again (#538).
    expect(
      read(
        bookkeepingSentence(
          entry('invoice.accounts_assigned_again', { about: { invoiceId: 'i', number: 'RE-1' } }),
          'en-US',
        ),
      ),
    ).toBe('had the accounts of RE-1 assigned again.');
  });

  // The invoice's number is the position's: the subject is where the sentence puts the invoice.
  it('sets apart the subject where it stands, not where its text first occurs', () => {
    const chosen = entry('invoice.account_chosen', {
      about: { invoiceId: 'i', number: '1' },
      oldValue: { '0': { account: '4930' } },
      newValue: { '0': { account: '3400' } },
    });
    expect(bookkeepingSentence(chosen, 'en-US')).toEqual({
      before: 'chose the account of position 1 of ',
      subject: '1',
      after: '.',
    });
  });

  it('says accounts were chosen for several positions at once', () => {
    const chosen = entry('invoice.account_chosen', {
      oldValue: { '0': { account: '1' }, '1': { account: '2' } },
      newValue: { '0': { account: '3' }, '1': { account: '4' } },
    });
    expect(read(bookkeepingSentence(chosen, 'en-US'))).toBe(
      'chose accounts of the positions of (deleted since).',
    );
    expect(statements(chosen, 'en-US')).toEqual([
      'Position 1: account 1 → 3',
      'Position 2: account 2 → 4',
    ]);
  });

  it('states what an assignment, an analysis and a new invoice did', () => {
    expect(
      statements(
        entry('invoice.accounts_assigned', {
          ...SYSTEM,
          newValue: { '0': { account: '4930', bookingKey: '401' } },
        }),
        'en-US',
      ),
    ).toEqual(['Position 1: account none → 4930, booking key none → 401']);
    expect(
      statements(
        entry('document.analysed', {
          ...SYSTEM,
          newValue: { status: 'ACTION_NEEDED', model: 'gemini-x', promptVersion: 7 },
        }),
        'en-US',
      ),
    ).toEqual(['Result: Action needed', 'Read with gemini-x, prompt version 7']);
    expect(statements(entry('document.analysed', SYSTEM), 'en-US')).toEqual([]);
    expect(
      statements(
        entry('invoice.created', { ...SYSTEM, newValue: { status: 'SOMETHING' } }),
        'en-US',
      ),
    ).toEqual(['Status of the invoice: SOMETHING']);
    expect(statements(entry('invoice.analysed_again', SYSTEM), 'en-US')).toEqual([]);
    expect(statements(entry('invoice.checked'), 'en-US')).toEqual([]);
    expect(statements(entry('document.deleted'), 'en-US')).toEqual([]);
  });

  it('keeps a reason in its own words with the invoice, not in the log', () => {
    expect(
      statements(
        entry('invoice.values_changed', {
          oldValue: { status: 'ANALYSED' },
          newValue: { status: 'ANALYSED', changed: ['identity.invoiceNumber'], reason: 'OTHER' },
        }),
        'en-US',
      ),
    ).toEqual([
      'Changed: Identity · Invoice number',
      'Reason: another reason, in the words kept with the invoice',
    ]);
  });

  // An account chosen keeps the person's reason too, as a change of values does.
  it('says the reason an account was chosen for', () => {
    expect(
      statements(
        entry('invoice.account_chosen', {
          oldValue: { '0': { account: '4930', bookingKey: '401' } },
          newValue: { '0': { account: '4980', bookingKey: '401' }, reason: 'WRONGLY_READ' },
        }),
        'en-US',
      ),
    ).toEqual(['Position 1: account 4930 → 4980', 'Reason: Wrongly read']);
  });

  it('sets apart what is rare and has consequences', () => {
    expect(weighty(entry('document.deleted'))).toBe(true);
    expect(weighty(entry('document.uploaded'))).toBe(false);
    // Doubts let stand that no correction cleared (ADR 0061).
    expect(weighty(entry('invoice.continued'))).toBe(true);
    expect(weighty(entry('invoice.checked'))).toBe(false);
  });

  // ADR 0061: a person continued an invoice despite its doubts, confirming them as printed.
  describe('a continuation', () => {
    const KAISER = { invoiceId: 'i', number: 'RE-1' };
    const confirmed = [
      { field: 'amounts.net', doubt: 'NET_AND_TAX_ARE_NOT_GROSS' },
      { field: 'amounts.gross', doubt: 'NET_AND_TAX_ARE_NOT_GROSS' },
      { field: 'amounts.gross', doubt: 'LOW_CONFIDENCE' },
    ];

    it('says how many doubts the invoice was continued despite', () => {
      const said = (newValue: Record<string, unknown>) =>
        read(bookkeepingSentence(entry('invoice.continued', { about: KAISER, newValue }), 'en-US'));

      expect(said({ confirmed })).toBe('continued the invoice RE-1 despite 3 doubts.');
      expect(said({ confirmed: confirmed.slice(0, 1) })).toBe(
        'continued the invoice RE-1 despite 1 doubt.',
      );
      expect(bookkeepingSentence(entry('invoice.continued', { about: KAISER }), 'en-US')).toEqual({
        before: 'continued the invoice ',
        subject: 'RE-1',
        after: ' despite 0 doubts.',
      });
    });

    it('names the values confirmed, each once, and the note only as kept as a fingerprint', () => {
      expect(
        statements(
          entry('invoice.continued', { newValue: { confirmed, noteHash: 'b'.repeat(64) } }),
          'en-US',
        ),
      ).toEqual([
        'Confirmed as on the document: Amounts · Net total, Amounts · Gross total',
        'Note: kept as a fingerprint',
      ]);
      expect(
        statements(
          entry('invoice.continued', { newValue: { confirmed, noteHash: null } }),
          'en-US',
        ),
      ).toEqual(['Confirmed as on the document: Amounts · Net total, Amounts · Gross total']);
    });
  });

  // Another person's upload, or a step of its own, ends the line of the first person's uploads.
  it('bundles only the uploads of one person with what rechnum did after them', () => {
    const upload = (position: number, userId: string) =>
      entry('document.uploaded', {
        position,
        targetId: `doc-${position}`,
        actor: { userId, deleted: false },
      });
    const shown = lines([
      entry('invoice.checked', { position: 6 }),
      upload(5, 'user-3'),
      upload(4, 'user-1'),
      upload(3, 'user-1'),
      entry('document.analysed', { ...SYSTEM, position: 2, targetId: 'doc-3' }),
      upload(1, 'user-1'),
    ]);
    expect(shown.map((line) => line.kind)).toEqual(['entry', 'entry', 'bundle']);
    expect(shown[2].kind === 'bundle' && shown[2].entries.map((each) => each.position)).toEqual([
      4, 3, 2, 1,
    ]);
    expect(bundleSteps([entry('document.analysed', SYSTEM)])).toBe('1 read');
  });

  // A deleted account has no address: it is not taken for whoever uploaded next to it.
  it('tells people apart by their account, and a deleted account from everyone', () => {
    const deleted = { userId: null, email: null, deleted: true };
    const upload = (position: number, actor: AuditLogEntry['actor']) =>
      entry('document.uploaded', { position, targetId: `doc-${position}`, actor });
    const shown = lines([
      upload(4, deleted),
      upload(3, deleted),
      upload(2, { userId: 'user-1', deleted: false }),
      upload(1, { userId: 'user-1', email: 'anna@muster.de', deleted: false }),
    ]);
    expect(shown.map((line) => line.kind)).toEqual(['entry', 'entry', 'bundle']);
    expect(shown[2].kind === 'bundle' && shown[2].entries.map((each) => each.position)).toEqual([
      2, 1,
    ]);
  });

  // Uploaded hours apart, or among another person's documents: not taken in together.
  it('bundles uploads within ten minutes of each other, with only the steps about their documents', () => {
    const at = (time: string) => `2026-11-28T${time}:00Z`;
    const upload = (position: number, time: string, userId = 'user-1') =>
      entry('document.uploaded', {
        position,
        occurredAt: at(time),
        targetId: `doc-${position}`,
        actor: { userId, deleted: false },
      });
    const step = (position: number, time: string, action: string, document: string) =>
      entry(action, {
        ...SYSTEM,
        position,
        occurredAt: at(time),
        ...(action.startsWith('invoice.')
          ? {
              targetId: `inv-${position}`,
              about: { invoiceId: `inv-${position}`, documentId: document },
            }
          : { targetId: document }),
      });
    const shown = lines([
      step(10, '17:04', 'invoice.created', 'doc-4'),
      step(9, '17:03', 'invoice.created', 'doc-5'),
      step(8, '17:02', 'document.analysed', 'doc-7'),
      upload(7, '17:00'),
      step(6, '16:58', 'document.analysed', 'doc-4'),
      upload(5, '16:55'),
      upload(4, '16:50', 'user-3'),
      step(3, '09:01', 'invoice.accounts_assigned', 'doc-1'),
      upload(2, '09:00'),
      upload(1, '08:59'),
    ]);
    expect(
      shown.map((line) =>
        line.kind === 'entry' ? line.entry.position : line.entries.map((each) => each.position),
      ),
    ).toEqual([10, [9, 8, 7, 5], 6, 4, [3, 2, 1]]);
  });

  // Choosing what the analysis proposed changes who chose, not what is booked.
  it('says a person confirmed the account and key of a position they kept', () => {
    const proposed = { account: '4930', bookingKey: '401', confidence: 92, run: 'run-1' };
    const other = { account: '3400', bookingKey: null, confidence: 80, run: 'run-1' };
    const confirmed = entry('invoice.account_chosen', {
      about: { invoiceId: 'i', number: 'RE-1' },
      oldValue: { '0': other, '1': { ...proposed, chosenBy: null } },
      newValue: { '0': other, '1': { ...proposed, chosenBy: 'user-1', confidence: 0 } },
    });
    expect(read(bookkeepingSentence(confirmed, 'en-US'))).toBe(
      'confirmed the account of position 2 of RE-1.',
    );
    expect(statements(confirmed, 'en-US')).toEqual([
      'Position 2: account 4930 and booking key 401 confirmed',
    ]);
  });

  // A run records each position anew, with its confidence and run: only a new account or key is news.
  it('names only the positions whose account or key a new run changed', () => {
    const assigned = entry('invoice.accounts_assigned', {
      ...SYSTEM,
      oldValue: {
        '0': { account: '4930', bookingKey: '401', confidence: 70, run: 'run-1' },
        '1': { account: '3400', bookingKey: null, confidence: 60, run: 'run-1' },
      },
      newValue: {
        '0': { account: '4930', bookingKey: '401', confidence: 90, run: 'run-2' },
        '1': { account: '3400', bookingKey: '402', confidence: 60, run: 'run-2' },
      },
    });
    expect(statements(assigned, 'en-US')).toEqual([
      'Position 2: account 3400 unchanged, booking key none → 402',
    ]);
  });
});
