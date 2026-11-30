import { Dialog } from '@angular/cdk/dialog';
import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuditLogEntry, Member, Permission } from '../api';
import {
  accessToken,
  authPageProviders,
  clickButton,
  findButton,
  settle,
  signIn,
  text,
} from '../auth/testing';
import { AuditLog, periodStart } from './audit-log';
import { Organizations } from './organizations';
import { answerSelection, organization } from './testing';

const LIST = '/api/organizations/current/audit-log';

function entry(
  position: number,
  occurredAt: string,
  action: string,
  details: Partial<AuditLogEntry> = {},
): AuditLogEntry {
  return {
    position,
    occurredAt,
    action,
    actor: {
      userId: 'user-1',
      email: 'anna@muster.de',
      firstName: 'Anna',
      lastName: 'Neumann',
      deleted: false,
    },
    actorRole: 'OWNER',
    hash: 'a'.repeat(64),
    ...details,
  };
}

const LEA = {
  userId: 'user-3',
  email: 'lea@muster.de',
  firstName: 'Lea',
  lastName: 'Koch',
  deleted: false,
};
const DELETED = { userId: null, email: null, firstName: null, lastName: null, deleted: true };

describe('AuditLog', () => {
  afterEach(() => {
    // The Filter panel lives outside the fixture, in the CDK overlay container.
    globalThis.document.querySelectorAll('.cdk-overlay-container').forEach((each) => each.remove());
  });

  async function render(
    permissions: Permission[] = ['VIEW_ORGANIZATION', 'VIEW_AUDIT_LOG'],
    allowed = true,
    membersLoad = true,
  ) {
    TestBed.configureTestingModule({
      // The times below are UTC; without this they would shift with the machine's time zone.
      providers: [
        ...authPageProviders,
        { provide: DATE_PIPE_DEFAULT_OPTIONS, useValue: { timezone: 'UTC' } },
      ],
    });
    await signIn('user-1');
    const http = TestBed.inject(HttpTestingController);
    const selected = TestBed.inject(Organizations).selectAny();
    http
      .expectOne('/api/organizations')
      .flush([{ ...organization('org-1', 'Muster GmbH'), permissions }]);
    await Promise.resolve();
    answerSelection('org-1');
    await selected;
    const fixture = TestBed.createComponent(AuditLog);
    fixture.detectChanges();
    const members: Member[] = [
      {
        userId: 'user-1',
        email: 'anna@muster.de',
        role: 'OWNER',
        joinedAt: '2026-10-03T09:00:00Z',
      },
      {
        userId: 'user-3',
        email: 'lea@muster.de',
        role: 'ADMIN',
        joinedAt: '2026-10-05T09:00:00Z',
        firstName: 'Lea',
        lastName: 'Koch',
      },
    ];
    if (allowed) {
      const request = http.expectOne('/api/organizations/current/members');
      if (membersLoad) {
        request.flush(members);
      } else {
        request.flush(null, { status: 503, statusText: 'Unavailable' });
      }
    }
    return { fixture, http };
  }

  function list(http: HttpTestingController): TestRequest {
    return http.expectOne((request) => request.url === LIST);
  }

  // Each part of an entry as it is read out: time, avatar, what happened, the role, the area.
  function status(fixture: ComponentFixture<unknown>): string {
    return (
      (fixture.nativeElement as HTMLElement)
        .querySelector('[role="status"].sr-only')
        ?.textContent?.trim() ?? ''
    );
  }

  // Asked only when the organization worked in is no longer in the list.
  function answerSelectionIfAsked(http: HttpTestingController) {
    http
      .match('/api/auth/organization')
      .forEach((request) =>
        request.flush({ accessToken: accessToken('user-1', 'org-1'), expiresIn: 900 }),
      );
  }

  /** Each line as it reads: time, avatar, then the sentence with who, role and number. */
  function entries(fixture: ComponentFixture<unknown>): string[] {
    const clean = (element: Element) => element.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('li')).map((item) =>
      Array.from(item.firstElementChild?.children ?? [])
        // The details button and panel are checked on their own.
        .filter((part) => part.tagName !== 'BUTTON')
        .flatMap((part) => (part.tagName === 'DIV' ? Array.from(part.children) : [part]))
        .filter((part) => part.tagName !== 'BUTTON')
        .map(clean)
        .join(' | '),
    );
  }

  // As the server reads it: the client encodes the values itself.
  function param(request: TestRequest, name: string): string | null {
    return new URL(request.request.urlWithParams, 'http://localhost').searchParams.get(name);
  }

  function days(fixture: ComponentFixture<unknown>): string[] {
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('h3')).map(
      (day) => day.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    );
  }

  function menu(fixture: ComponentFixture<unknown>): HTMLButtonElement {
    return (fixture.nativeElement as HTMLElement).querySelector('ui-filter-menu button')!;
  }

  /** The choices of a group in the Filter panel, which lives in the CDK overlay container. */
  async function choices(
    fixture: ComponentFixture<unknown>,
    legend: string,
  ): Promise<HTMLLabelElement[]> {
    if (menu(fixture).getAttribute('aria-expanded') !== 'true') {
      menu(fixture).click();
      await settle(fixture);
    }
    const group = Array.from(
      globalThis.document.querySelectorAll('.cdk-overlay-container fieldset'),
    ).find((fieldset) => fieldset.querySelector('legend')?.textContent?.trim() === legend)!;
    return Array.from(group.querySelectorAll('label'));
  }

  async function choose(fixture: ComponentFixture<unknown>, legend: string, label: string) {
    const choice = (await choices(fixture, legend)).find(
      (each) => each.textContent?.trim() === label,
    )!;
    choice.querySelector('input')!.click();
    await settle(fixture);
  }

  function chips(fixture: ComponentFixture<unknown>): string[] {
    return Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('ui-filter-chip button'),
    ).map((chip) => chip.getAttribute('aria-label') ?? '');
  }

  it('lists the entries by day, newest first, with who acted in which role and what happened', async () => {
    const { fixture, http } = await render();

    list(http).flush({
      entries: [
        entry(3, '2026-11-13T14:05:00Z', 'member.role_changed', {
          subject: LEA,
          oldValue: { role: 'ACCOUNTANT' },
          newValue: { role: 'ADMIN' },
        }),
        entry(2, '2026-11-13T09:15:00Z', 'invitation.created', {
          newValue: { email: 'm.schulz@muster.de', role: 'VIEWER' },
        }),
        entry(1, '2026-11-12T10:02:00Z', 'organization.created', {
          newValue: { name: 'Muster GmbH' },
        }),
      ],
      next: null,
    });
    await settle(fixture);

    expect(days(fixture)).toEqual([
      'Friday, November 13, 2026 · 2 entries',
      'Thursday, November 12, 2026 · 1 entry',
    ]);
    expect(entries(fixture)).toEqual([
      '2:05 PM | AN | Anna Neumann changed the role of Lea Koch from Accountant to Administrator. · Owner · no. 3',
      '9:15 AM | AN | Anna Neumann invited m.schulz@muster.de. · Owner · no. 2',
      '10:02 AM | AN | Anna Neumann created Muster GmbH. · Owner · no. 1',
    ]);
  });

  // At 320 px the meta wraps rather than being cut off; only an entry's number stays together.
  it('lets the role and number after a sentence wrap, keeping the number together', async () => {
    const { fixture, http } = await render();
    const upload = (position: number) =>
      entry(position, '2026-11-28T12:39:00Z', 'document.uploaded', {
        targetId: `doc-${position}`,
        newValue: { fileName: `${position}.pdf` },
      });
    list(http).flush({
      entries: [entry(3, '2026-11-28T13:00:00Z', 'member.left'), upload(2), upload(1)],
      next: null,
    });
    await settle(fixture);

    const metas = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('li p > span.text-muted'),
    );
    expect(metas.map((meta) => meta.textContent?.trim())).toEqual([
      '· Owner · no.\u00A03',
      '· Owner · no.\u00A01–2',
    ]);
    metas.forEach((meta) => expect(meta.className).not.toContain('whitespace-nowrap'));
  });

  it('says what happened to an invitation, and names an action this client does not know as recorded', async () => {
    const { fixture, http } = await render();
    list(http).flush({
      entries: [
        entry(4, '2026-11-13T16:00:00Z', 'invitation.renewed', {
          newValue: { email: 'm.schulz@muster.de' },
        }),
        entry(3, '2026-11-13T15:00:00Z', 'invitation.resent', {
          newValue: { email: 'm.schulz@muster.de' },
        }),
        entry(2, '2026-11-13T14:00:00Z', 'member.left'),
        entry(1, '2026-11-13T13:00:00Z', 'example.future'),
      ],
      next: null,
    });
    await settle(fixture);

    expect(entries(fixture)).toEqual([
      '4:00 PM | AN | Anna Neumann renewed the invitation for m.schulz@muster.de. · Owner · no. 4',
      '3:00 PM | AN | Anna Neumann sent the invitation to m.schulz@muster.de again. · Owner · no. 3',
      '2:00 PM | AN | Anna Neumann left the organization. · Owner · no. 2',
      // Shown by its name rather than hidden: the log keeps every entry (GoBD).
      '1:00 PM | AN | Anna Neumann example.future · Owner · no. 1',
    ]);
  });

  // An invitee declines through the link, without an account; a deleted account is not named (ADR 0024).
  it('shows who has no account by address and a deleted account without a name', async () => {
    const { fixture, http } = await render();

    list(http).flush({
      entries: [
        entry(2, '2026-11-13T09:15:00Z', 'invitation.declined', {
          actor: undefined,
          actorRole: null,
          oldValue: { email: 'extern@steuer-beispiel.de', role: 'VIEWER' },
        }),
        entry(1, '2026-11-12T16:30:00Z', 'member.removed', {
          actor: DELETED,
          actorRole: 'ADMIN',
          subject: DELETED,
        }),
      ],
      next: null,
    });
    await settle(fixture);

    expect(entries(fixture)).toEqual([
      '9:15 AM | ? | extern@steuer-beispiel.de declined the invitation. · invited person, without an account · no. 2',
      '4:30 PM | ? | A deleted account removed a deleted account. · Administrator · no. 1',
    ]);
    expect(text(fixture)).not.toContain('Anna');
  });

  // Design canvas "Protokoll", options A and A: sentences with what they are about, rechnum as
  // itself, and a batch of documents as one line.
  describe('documents and invoices', () => {
    const KAISER = {
      invoiceId: 'inv-1',
      documentId: 'doc-1',
      sender: 'Kaiser Bürobedarf GmbH',
      number: 'RE-2026-11-4711',
      fileName: 'RE-2026-11-4711.pdf',
    };
    const SYSTEM = { actor: undefined, actorRole: null };

    it('says what happened to which invoice, with rechnum as who did it by itself', async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(9, '2026-11-28T13:20:00Z', 'invoice.check_withdrawn', { about: KAISER }),
          entry(8, '2026-11-28T13:15:00Z', 'invoice.checked', { about: KAISER }),
          entry(7, '2026-11-28T13:08:00Z', 'invoice.account_chosen', {
            about: KAISER,
            oldValue: { '2': { account: '4930', bookingKey: null }, '0': { account: '4930' } },
            newValue: { '2': { account: '4930', bookingKey: '401' }, '0': { account: '4930' } },
          }),
          entry(6, '2026-11-28T13:05:00Z', 'invoice.account_chosen', {
            about: KAISER,
            oldValue: { '0': { account: '4930' } },
            newValue: { '0': { account: '3400' } },
          }),
          entry(5, '2026-11-28T13:00:00Z', 'invoice.values_changed', {
            about: KAISER,
            newValue: { changed: ['positions[3].quantity'], reason: 'WRONGLY_READ' },
          }),
          entry(4, '2026-11-28T12:55:00Z', 'invoice.values_changed', {
            about: undefined,
            newValue: { changed: ['identity.invoiceDate', 'sender.name'] },
          }),
          entry(3, '2026-11-28T12:40:00Z', 'invoice.accounts_assigned', {
            ...SYSTEM,
            about: KAISER,
          }),
          entry(2, '2026-11-28T12:39:00Z', 'invoice.created', { ...SYSTEM, about: KAISER }),
          entry(1, '2026-11-28T12:38:00Z', 'document.deleted', {
            about: undefined,
            newValue: { fileName: 'Alt.pdf', size: 2048, sha256: 'b'.repeat(64) },
          }),
        ],
        next: null,
      });
      await settle(fixture);

      expect(entries(fixture)).toEqual([
        '1:20 PM | AN | Anna Neumann took back the check of the invoice Kaiser Bürobedarf GmbH · RE-2026-11-4711. · Owner · no. 9',
        '1:15 PM | AN | Anna Neumann marked the invoice Kaiser Bürobedarf GmbH · RE-2026-11-4711 as checked. · Owner · no. 8',
        '1:08 PM | AN | Anna Neumann chose the booking key of position 3 of Kaiser Bürobedarf GmbH · RE-2026-11-4711. · Owner · no. 7',
        '1:05 PM | AN | Anna Neumann chose the account of position 1 of Kaiser Bürobedarf GmbH · RE-2026-11-4711. · Owner · no. 6',
        '1:00 PM | AN | Anna Neumann changed Position 4 · Quantity of the invoice Kaiser Bürobedarf GmbH · RE-2026-11-4711. · Owner · no. 5',
        // Gone with its document: no name to show, and none kept in the log (GDPR).
        '12:55 PM | AN | Anna Neumann changed 2 values of the invoice (deleted since). · Owner · no. 4',
        '12:40 PM |  | rechnum assigned accounts to the positions of Kaiser Bürobedarf GmbH · RE-2026-11-4711. · automatically · no. 3',
        '12:39 PM |  | rechnum made the invoice Kaiser Bürobedarf GmbH · RE-2026-11-4711. · automatically · no. 2',
        // The file name the entry kept, after the document was deleted for good (GoBD).
        '12:38 PM | AN | Anna Neumann deleted “Alt.pdf” for good. · Owner · no. 1',
      ]);
      const element = fixture.nativeElement as HTMLElement;
      // What it is about stands out; so do the rare steps with consequences.
      expect(element.querySelector('#sentence-9 .font-bold')?.textContent).toBe(
        'Kaiser Bürobedarf GmbH · RE-2026-11-4711',
      );
      expect(
        element.querySelector('#sentence-6 .font-bold')?.previousSibling?.textContent?.trim(),
      ).toBe('chose the account of position 1 of');
      expect(element.querySelector('#entry-9')!.className).toContain('shadow-');
      expect(element.querySelector('#entry-8')!.className).not.toContain('shadow-');
      expect(text(fixture)).not.toContain('Someone without an account');
    });

    // ADR 0061: continued despite doubts, set apart as a withdrawn check is.
    it('says an invoice was continued despite its doubts, set apart', async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(2, '2026-11-28T13:20:00Z', 'invoice.continued', {
            about: KAISER,
            newValue: {
              confirmed: [{ field: 'amounts.gross', doubt: 'NET_AND_TAX_ARE_NOT_GROSS' }],
              noteHash: 'c'.repeat(64),
            },
          }),
          entry(1, '2026-11-28T13:15:00Z', 'invoice.checked', { about: KAISER }),
        ],
        next: null,
      });
      await settle(fixture);

      expect(entries(fixture)[0]).toBe(
        '1:20 PM | AN | Anna Neumann continued the invoice Kaiser Bürobedarf GmbH · RE-2026-11-4711 despite 1 doubt. · Owner · no. 2',
      );
      const element = fixture.nativeElement as HTMLElement;
      expect(element.querySelector('#entry-2')!.className).toContain('shadow-');
      expect(element.querySelector('#entry-1')!.className).not.toContain('shadow-');
    });

    it('shows documents one person uploaded together as one line, entry by entry on request', async () => {
      const { fixture, http } = await render();
      const upload = (position: number, name: string) =>
        entry(position, '2026-11-28T12:39:00Z', 'document.uploaded', {
          targetId: `doc-${position}`,
          newValue: { fileName: name },
          about: { documentId: `doc-${position}`, fileName: name },
        });
      const of = (document: string) => ({ ...SYSTEM, about: { ...KAISER, documentId: document } });
      list(http).flush({
        entries: [
          entry(7, '2026-11-28T12:41:00Z', 'invoice.accounts_assigned', of('doc-1')),
          entry(6, '2026-11-28T12:40:00Z', 'invoice.created', of('doc-2')),
          entry(5, '2026-11-28T12:40:00Z', 'invoice.created', of('doc-1')),
          entry(4, '2026-11-28T12:39:00Z', 'document.analysed', {
            ...of('doc-2'),
            targetId: 'doc-2',
          }),
          entry(3, '2026-11-28T12:39:00Z', 'document.analysed', {
            ...of('doc-1'),
            targetId: 'doc-1',
          }),
          upload(2, 'a.pdf'),
          upload(1, 'b.pdf'),
        ],
        next: null,
      });
      await settle(fixture);

      expect(entries(fixture)).toEqual([
        '12:39 PM | AN | Anna Neumann uploaded 2 documents. · Owner · no. 1–7 | rechnum · 2 read · 2 invoices made · accounts assigned for 1',
      ]);
      const toggle = findButton(fixture, 'Show the 7 entries one by one')!;
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      // It controls the single entries only while they are there.
      expect(toggle.hasAttribute('aria-controls')).toBe(false);

      toggle.click();
      await settle(fixture);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(
        globalThis.document.getElementById(toggle.getAttribute('aria-controls')!)?.tagName,
      ).toBe('OL');
      expect(entries(fixture).length).toBe(8);
      expect(entries(fixture)[7]).toBe(
        '12:39 PM | AN | Anna Neumann uploaded “b.pdf”. · Owner · no. 1',
      );

      clickButton(fixture, 'Hide the single entries');
      await settle(fixture);
      expect(entries(fixture).length).toBe(1);
    });

    // Filtered by a person, rechnum's own steps are not in the list: the line says nothing of them.
    it('says nothing of rechnum in a bundle without its steps', async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [2, 1].map((position) =>
          entry(position, '2026-11-28T12:39:00Z', 'document.uploaded', {
            targetId: `doc-${position}`,
            newValue: { fileName: `${position}.pdf` },
          }),
        ),
        next: null,
      });
      await settle(fixture);

      expect(entries(fixture)).toEqual([
        '12:39 PM | AN | Anna Neumann uploaded 2 documents. · Owner · no. 1–2',
      ]);
      expect(text(fixture)).not.toContain('rechnum');
    });

    // A single upload, or one among other steps, stays a line of its own.
    it('keeps a single upload as its own line', async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(2, '2026-11-28T12:40:00Z', 'document.analysed', {
            ...SYSTEM,
            about: { documentId: 'doc-1', fileName: 'a.pdf' },
          }),
          entry(1, '2026-11-28T12:39:00Z', 'document.uploaded', {
            newValue: { fileName: 'a.pdf', duplicateOf: 'doc-0' },
            about: { documentId: 'doc-1', fileName: 'a.pdf' },
          }),
        ],
        next: null,
      });
      await settle(fixture);

      expect(entries(fixture)).toEqual([
        '12:40 PM |  | rechnum read “a.pdf”. · automatically · no. 2',
        '12:39 PM | AN | Anna Neumann uploaded “a.pdf”, possibly a copy of an earlier upload. · Owner · no. 1',
      ]);
    });

    it('says what changed in plain words, that the values are with the invoice, and opens it', async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(5, '2026-11-28T13:00:00Z', 'invoice.values_changed', {
            about: KAISER,
            oldValue: { status: 'ACTION_NEEDED' },
            newValue: {
              status: 'ANALYSED',
              changed: ['positions[3].quantity'],
              reason: 'WRONGLY_READ',
              reasonTextHash: null,
            },
          }),
        ],
        next: null,
      });
      await settle(fixture);
      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>('button[aria-describedby="sentence-5"]')!
        .click();
      await settle(fixture);

      const panel = (fixture.nativeElement as HTMLElement).querySelector('#details-5')!;
      // The chevron turns, unless motion is reduced.
      expect(
        (fixture.nativeElement as HTMLElement).querySelector(
          'button[aria-describedby="sentence-5"] ui-icon',
        )!.className,
      ).toContain('motion-reduce:transition-none');
      expect(
        Array.from(panel.querySelectorAll('ul li')).map((item) => item.textContent?.trim()),
      ).toEqual([
        'Changed: Position 4 · Quantity',
        'Reason: Wrongly read',
        'Status of the invoice: Action needed → To check',
      ]);
      // No table of internal fields: what was stored only on request.
      expect(panel.querySelector('table')).toBeNull();
      expect(panel.textContent).toContain('The values themselves are not in the audit log');
      expect(panel.querySelector('details pre')?.textContent).toContain('"reasonTextHash": null');

      clickButton(fixture, 'See the values and their history at the invoice');
      await settle(fixture);
      expect(globalThis.document.querySelector('app-invoice-window')).not.toBeNull();
      TestBed.inject(Dialog).closeAll();
    });

    it('names the positions whose account or key was chosen, and offers no invoice that is gone', async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(2, '2026-11-28T13:08:00Z', 'invoice.account_chosen', {
            about: undefined,
            oldValue: { '2': { account: '4930', bookingKey: null }, '0': { account: '4930' } },
            newValue: { '2': { account: '3400', bookingKey: '401' }, '0': { account: '4930' } },
          }),
          entry(1, '2026-11-28T12:39:00Z', 'document.uploaded', {
            newValue: { fileName: 'a.pdf', size: 2048, sha256: 'c'.repeat(64) },
          }),
        ],
        next: null,
      });
      await settle(fixture);
      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>('button[aria-describedby="sentence-2"]')!
        .click();
      await settle(fixture);
      const element = fixture.nativeElement as HTMLElement;
      expect(
        Array.from(element.querySelectorAll('#details-2 ul li')).map((item) =>
          item.textContent?.trim(),
        ),
      ).toEqual(['Position 3: account 4930 → 3400, booking key none → 401']);
      expect(
        findButton(fixture, 'See the values and their history at the invoice'),
      ).toBeUndefined();
      // An account is in the log as it is: no note that it is kept elsewhere.
      expect(element.querySelector('#details-2')!.textContent).not.toContain(
        'not in the audit log',
      );

      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>('button[aria-describedby="sentence-1"]')!
        .click();
      await settle(fixture);
      expect(
        Array.from(element.querySelectorAll('#details-1 ul li')).map((item) =>
          item.textContent?.trim(),
        ),
      ).toEqual(['File: a.pdf', 'Size: 2 KB', `Checksum of the file (SHA-256): ${'c'.repeat(64)}`]);
      // A document entry is not about an invoice's values.
      expect(element.querySelector('#details-1')!.textContent).not.toContain(
        'not in the audit log',
      );
    });
  });

  it('opens the invoice an account was chosen for, and closes it with the page', async () => {
    const { fixture, http } = await render();
    list(http).flush({
      entries: [
        entry(1, '2026-11-28T13:08:00Z', 'invoice.account_chosen', {
          about: { invoiceId: 'inv-1', documentId: 'doc-1', number: 'RE-1', sender: 'Kaiser' },
          oldValue: { '0': { account: '4930' } },
          newValue: { '0': { account: '3400' } },
        }),
      ],
      next: null,
    });
    await settle(fixture);
    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('button[aria-describedby="sentence-1"]')!
      .click();
    await settle(fixture);

    clickButton(fixture, 'Open the invoice');
    await settle(fixture);
    expect(globalThis.document.querySelector('app-invoice-window')).not.toBeNull();
    // The window goes with the page, so no invoice of another organization stays on screen.
    fixture.destroy();
    await settle();
    expect(globalThis.document.querySelector('app-invoice-window')).toBeNull();
  });

  describe('details', () => {
    function details(fixture: ComponentFixture<unknown>, position: number) {
      const element = fixture.nativeElement as HTMLElement;
      const button = element.querySelector<HTMLButtonElement>(
        `button[aria-describedby="sentence-${position}"]`,
      )!;
      const panel = element.querySelector(`#details-${position}`);
      // As a screen reader reads them: what is hidden from it left out.
      const read = (cell: Element) => {
        const copy = cell.cloneNode(true) as Element;
        copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
        return copy.textContent?.trim();
      };
      const rows = Array.from(panel?.querySelectorAll('tbody tr') ?? []).map((row) =>
        Array.from(row.children).map(read),
      );
      return { button, panel, rows };
    }

    it("shows what changed, before and after, with the entry's number, time and checksum", async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(6, '2026-11-13T14:05:00Z', 'member.role_changed', {
            subject: LEA,
            oldValue: { role: 'ACCOUNTANT' },
            newValue: { role: 'ADMIN' },
            hash: '3f9a'.padEnd(64, '0'),
          }),
        ],
        next: null,
      });
      await settle(fixture);
      expect(details(fixture, 6).panel).toBeNull();
      expect(details(fixture, 6).button.getAttribute('aria-expanded')).toBe('false');
      expect(details(fixture, 6).button.getAttribute('aria-label')).toBe('Details of entry no. 6');
      // Out of the row, e.g. in a list of buttons, the button still says what happened.
      const describedBy = details(fixture, 6).button.getAttribute('aria-describedby')!;
      expect(document.getElementById(describedBy)?.textContent).toContain(
        'changed the role of Lea Koch',
      );
      // Points only to a panel that is there.
      expect(details(fixture, 6).button.hasAttribute('aria-controls')).toBe(false);

      details(fixture, 6).button.click();
      await settle(fixture);

      const shown = details(fixture, 6);
      expect(shown.button.getAttribute('aria-expanded')).toBe('true');
      expect(shown.button.getAttribute('aria-controls')).toBe('details-6');
      expect(shown.rows).toEqual([['Role', 'Accountant', 'Administrator']]);
      // Each term with its value, as a screen reader reads the list.
      expect(
        Array.from(shown.panel?.querySelectorAll('dt, dd') ?? []).map((cell) =>
          cell.textContent?.replace(/\s+/g, ' ').trim(),
        ),
      ).toEqual([
        'Entry',
        'no. 6',
        'Time',
        'Friday, November 13, 2026, 2:05:00 PM GMT+00:00',
        'Checksum',
        '3f9a'.padEnd(64, '0'),
      ]);

      shown.button.click();
      await settle(fixture);
      expect(details(fixture, 6).panel).toBeNull();
    });

    // #386: a change of the thresholds says so, with both values before and after.
    it('shows a change of the thresholds with both values', async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(7, '2026-11-26T09:00:00Z', 'analysis.thresholds_changed', {
            oldValue: { average: 85, minimum: 70 },
            newValue: { average: 90, minimum: 75 },
          }),
        ],
        next: null,
      });
      await settle(fixture);
      expect(document.getElementById('sentence-7')?.textContent).toContain(
        'changed the thresholds of the analysis.',
      );

      details(fixture, 7).button.click();
      await settle(fixture);
      expect(details(fixture, 7).rows).toEqual([
        ['Average of an invoice', '85 %', '90 %'],
        ['At least for each value', '70 %', '75 %'],
      ]);
    });

    // The organization's tax ids and sites (#442): which fields changed, never their values (ADR 0051).
    it('says changes of the tax ids, the chart, the lines of business and the sites, and which fields changed', async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(12, '2026-11-26T12:00:00Z', 'organization.head_office_changed', {
            newValue: { fields: ['headOffice'] },
          }),
          entry(11, '2026-11-26T11:00:00Z', 'organization.site_removed', {
            newValue: { fields: ['name', 'street'] },
          }),
          entry(10, '2026-11-26T10:30:00Z', 'organization.site_changed', {
            newValue: { fields: ['street', 'postcode'] },
          }),
          entry(9, '2026-11-26T10:00:00Z', 'organization.site_added', {
            newValue: { fields: ['name', 'street', 'postcode', 'city', 'headOffice'] },
          }),
          entry(8, '2026-11-26T09:30:00Z', 'organization.tax_ids_changed', {
            newValue: { fields: ['vatId', 'taxNumber', 'smallBusiness'] },
          }),
          entry(7, '2026-11-26T09:00:00Z', 'organization.chart_changed', {
            newValue: { fields: ['chart'] },
          }),
          entry(6, '2026-11-26T08:30:00Z', 'organization.lines_of_business_changed', {
            newValue: { fields: ['linesOfBusiness', 'main'] },
          }),
          entry(5, '2026-11-26T08:00:00Z', 'chart.copy_added', {
            newValue: { fields: ['name', 'standard'] },
          }),
          entry(4, '2026-11-26T07:45:00Z', 'chart.copy_renamed', {
            newValue: { fields: ['name'] },
          }),
          entry(3, '2026-11-26T07:30:00Z', 'chart.copy_deleted', {
            newValue: { fields: ['name', 'standard'] },
          }),
          entry(2, '2026-11-26T07:15:00Z', 'chart.account_changed', {
            newValue: { fields: ['4930.name'] },
          }),
        ],
        next: null,
      });
      await settle(fixture);
      const sentence = (position: number) =>
        document.getElementById(`sentence-${position}`)?.textContent;
      expect(sentence(8)).toContain('changed the tax ids.');
      expect(sentence(9)).toContain('added a site.');
      expect(sentence(10)).toContain('changed a site.');
      expect(sentence(11)).toContain('removed a site.');
      expect(sentence(12)).toContain('changed the head office.');

      // Which fields, on a line of their own; no table of values before and after.
      details(fixture, 10).button.click();
      await settle(fixture);
      expect(details(fixture, 10).panel?.textContent).toContain(
        'Changed: Street and number, Postcode',
      );
      expect(details(fixture, 10).rows).toEqual([]);
      details(fixture, 8).button.click();
      await settle(fixture);
      expect(details(fixture, 8).panel?.textContent).toContain(
        'Changed: VAT id, Tax number, Small business (§ 19 UStG)',
      );
      expect(sentence(7)).toContain('chose the chart of accounts.');
      expect(sentence(6)).toContain('changed the lines of business.');
      expect(sentence(5)).toContain('copied a chart of accounts.');
      expect(sentence(4)).toContain('renamed a copy of a chart of accounts.');
      expect(sentence(3)).toContain('deleted a copy of a chart of accounts.');
      expect(sentence(2)).toContain('changed an account of a copy of a chart of accounts.');
      details(fixture, 5).button.click();
      await settle(fixture);
      expect(details(fixture, 5).panel?.textContent).toContain('Changed: Name, Standard');
      details(fixture, 6).button.click();
      await settle(fixture);
      expect(details(fixture, 6).panel?.textContent).toContain(
        'Changed: Lines of business, Main line of business',
      );
    });

    it('shows one entry at a time', async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(2, '2026-11-13T14:05:00Z', 'member.left', { oldValue: { role: 'VIEWER' } }),
          entry(1, '2026-11-12T10:02:00Z', 'organization.created', {
            newValue: { name: 'Muster GmbH' },
          }),
        ],
        next: null,
      });
      await settle(fixture);

      details(fixture, 2).button.click();
      await settle(fixture);
      details(fixture, 1).button.click();
      await settle(fixture);

      expect(details(fixture, 2).panel).toBeNull();
      expect(details(fixture, 1).rows).toEqual([['Name', 'none', 'Muster GmbH']]);
    });

    // Ids say nothing to a reader: who invited is shown by name.
    it("shows an invitation's values by name and date, without ids", async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(1, '2026-11-13T11:42:00Z', 'invitation.created', {
            newValue: {
              email: 'm.schulz@muster.de',
              role: 'ACCOUNTANT',
              invitedBy: 'user-1',
              expiresAt: '2026-11-20T11:42:00Z',
            },
          }),
        ],
        next: null,
      });
      await settle(fixture);

      details(fixture, 1).button.click();
      await settle(fixture);

      expect(details(fixture, 1).rows).toEqual([
        ['Email', 'none', 'm.schulz@muster.de'],
        ['Role', 'none', 'Accountant'],
        // Intl puts a narrow no-break space before AM.
        ['Valid until', 'none', 'Nov 20, 2026, 11:42:00\u202fAM'],
        ['Invited by', 'none', 'anna@muster.de'],
      ]);
      expect(text(fixture)).not.toContain('user-1');
    });

    it('shows what an export held and the state of the log it was taken from', async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(9, '2026-11-13T15:00:00Z', 'audit_log.exported', {
            newValue: {
              area: 'member',
              actor: 'user-3',
              entries: 4,
              head: { position: 8, hash: 'b'.repeat(64) },
            },
          }),
        ],
        next: null,
      });
      await settle(fixture);

      details(fixture, 9).button.click();
      await settle(fixture);

      expect(details(fixture, 9).rows).toEqual([
        ['Area', 'none', 'Members'],
        ['Person', 'none', 'Lea Koch'],
        ['Entries', 'none', '4'],
        ['Newest entry then', 'none', `no. 8, checksum ${'b'.repeat(64)}`],
      ]);
    });

    it('shows the period an export covered, and values this client does not know as recorded', async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(9, '2026-11-13T15:00:00Z', 'audit_log.exported', {
            newValue: {
              from: '2026-10-01T00:00:00Z',
              until: '2026-11-01T00:00:00Z',
              head: 'unknown',
              format: { kind: 'csv' },
            },
          }),
        ],
        next: null,
      });
      await settle(fixture);

      details(fixture, 9).button.click();
      await settle(fixture);

      expect(details(fixture, 9).rows).toEqual([
        ['From', 'none', 'Oct 1, 2026, 12:00:00\u202fAM'],
        ['Until', 'none', 'Nov 1, 2026, 12:00:00\u202fAM'],
        ['Newest entry then', 'none', '"unknown"'],
        ['format', 'none', '{"kind":"csv"}'],
      ]);
    });

    // Withdrawn by someone else: who first offered access is not the actor, and stays visible (GoBD).
    it('names who invited, also when someone else withdrew the invitation', async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(3, '2026-11-14T09:00:00Z', 'invitation.revoked', {
            actor: LEA,
            actorRole: 'ADMIN',
            oldValue: { email: 'x@y.de', role: 'VIEWER', invitedBy: 'user-1', expiresAt: 'soon' },
          }),
        ],
        next: null,
      });
      await settle(fixture);

      details(fixture, 3).button.click();
      await settle(fixture);

      // A time that is none is shown as recorded rather than breaking the page.
      expect(details(fixture, 3).rows).toEqual([
        ['Email', 'x@y.de', 'none'],
        ['Role', 'Read-only', 'none'],
        ['Valid until', 'soon', 'none'],
        ['Invited by', 'anna@muster.de', 'none'],
      ]);
    });

    it('says when a name could not be loaded rather than calling the person a former member', async () => {
      const { fixture, http } = await render(undefined, true, false);
      list(http).flush({
        entries: [
          entry(9, '2026-11-13T15:00:00Z', 'audit_log.exported', {
            newValue: { actor: 'user-3', entries: 1 },
          }),
        ],
        next: null,
      });
      await settle(fixture);

      details(fixture, 9).button.click();
      await settle(fixture);

      expect(details(fixture, 9).rows[0]).toEqual([
        'Person',
        'none',
        'a person whose name could not be loaded',
      ]);
    });

    it('calls someone not among the members a former member', async () => {
      const { fixture, http } = await render();
      list(http).flush({
        entries: [
          entry(8, '2026-11-13T14:00:00Z', 'audit_log.exported', {
            newValue: { actor: 'user-8', entries: 1 },
          }),
        ],
        next: null,
      });
      await settle(fixture);

      details(fixture, 8).button.click();
      await settle(fixture);

      expect(details(fixture, 8).rows[0]).toEqual(['Person', 'none', 'a former member']);
    });

    it('closes the details when another filter is chosen', async () => {
      const { fixture, http } = await render();
      const shown = { entries: [entry(6, '2026-11-13T14:05:00Z', 'member.left')], next: null };
      list(http).flush(shown);
      await settle(fixture);
      details(fixture, 6).button.click();
      await settle(fixture);

      clickButton(fixture, 'Members');
      await settle(fixture);
      list(http).flush(shown);
      await settle(fixture);

      expect(details(fixture, 6).panel).toBeNull();
    });
  });

  it('names an action this client does not know yet by itself', async () => {
    const { fixture, http } = await render();

    list(http).flush({
      entries: [entry(1, '2026-11-13T09:15:00Z', 'invoice.approved')],
      next: null,
    });
    await settle(fixture);

    expect(entries(fixture)[0]).toContain('Anna Neumann invoice.approved');
  });

  it('reads the last 30 days first, and again from the newest entry for each filter', async () => {
    vi.useFakeTimers({ now: new Date(2026, 10, 16, 12), toFake: ['Date'] });
    try {
      const { fixture, http } = await render();
      const first = list(http);
      expect(param(first, 'from')).toBe(new Date(2026, 9, 18).toISOString());
      expect(param(first, 'size')).toBe('50');
      first.flush({ entries: [], next: null });
      await settle(fixture);
      expect(text(fixture)).toContain('No entries for this selection.');

      clickButton(fixture, 'Members');
      await settle(fixture);
      const byArea = list(http);
      expect(param(byArea, 'area')).toBe('member,invitation');
      expect(findButton(fixture, 'Members')!.getAttribute('aria-pressed')).toBe('true');
      byArea.flush({ entries: [], next: null });

      await choose(fixture, 'Person', 'Lea Koch');
      const byPerson = list(http);
      expect(param(byPerson, 'actor')).toBe('user-3');
      expect(param(byPerson, 'area')).toBe('member,invitation');
      byPerson.flush({ entries: [], next: null });

      await choose(fixture, 'Period', 'Any time');
      const all = list(http);
      expect(param(all, 'from') !== null).toBe(false);
      expect(param(all, 'before') !== null).toBe(false);
      all.flush({ entries: [], next: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers the current members to filter by', async () => {
    const { fixture, http } = await render();
    list(http).flush({ entries: [], next: null });
    await settle(fixture);

    const options = (await choices(fixture, 'Person')).map((label) => label.textContent?.trim());
    expect(options).toEqual(['All people', 'anna@muster.de', 'Lea Koch']);
  });

  // The last 30 days are the default, yet hide older entries: they show as a filter too.
  it('shows the chosen person and period as chips that take them off', async () => {
    const { fixture, http } = await render();
    list(http).flush({ entries: [], next: null });
    await settle(fixture);
    expect(chips(fixture)).toEqual(['Remove filter: Last 30 days']);
    expect(menu(fixture).textContent?.replace(/\s+/g, ' ').trim()).toBe('Filter1, 1 active');
    // Only the default period hides older entries, yet that is a filter to reset too.
    expect(findButton(fixture, 'Reset filters')).toBeDefined();

    await choose(fixture, 'Person', 'Lea Koch');
    list(http).flush({ entries: [], next: null });
    await settle(fixture);
    expect(chips(fixture)).toEqual(['Remove filter: Lea Koch', 'Remove filter: Last 30 days']);

    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('ui-filter-chip button')!
      .click();
    await settle(fixture);
    const all = list(http);
    expect(param(all, 'actor')).toBeNull();
    expect(param(all, 'from') !== null).toBe(true);
    all.flush({ entries: [], next: null });

    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('ui-filter-chip button')!
      .click();
    await settle(fixture);
    expect(param(list(http), 'from')).toBeNull();
    expect(chips(fixture)).toEqual([]);
  });

  it('says when nothing matches and resets every filter, focus moving to the list', async () => {
    const { fixture, http } = await render();
    list(http).flush({ entries: [], next: null });
    await settle(fixture);
    clickButton(fixture, 'Members');
    await settle(fixture);
    list(http).flush({ entries: [], next: null });
    await choose(fixture, 'Person', 'Lea Koch');
    list(http).flush({ entries: [], next: null });
    await settle(fixture);

    expect(text(fixture)).toContain('No entries found');
    clickButton(fixture, 'Reset filters');
    await settle(fixture);
    const all = list(http);
    expect([param(all, 'area'), param(all, 'actor'), param(all, 'from')]).toEqual([
      null,
      null,
      null,
    ]);
    all.flush({ entries: [], next: null });
    await settle(fixture);
    await settle(fixture);

    const entriesRegion = globalThis.document.activeElement!;
    expect(entriesRegion.id).toBe('entries');
    // Focus shows where it went, as everywhere else in the app.
    expect(entriesRegion.className).toContain('focus-visible:outline');
    expect(chips(fixture)).toEqual([]);
    expect(findButton(fixture, 'All')!.getAttribute('aria-pressed')).toBe('true');
    // Nothing narrows the log any more: nothing to reset.
    expect(findButton(fixture, 'Reset filters')).toBeUndefined();
  });

  it('drops the entries of the previous filter while the new one loads', async () => {
    const { fixture, http } = await render();
    list(http).flush({
      entries: [entry(1, '2026-11-12T10:02:00Z', 'organization.created')],
      next: 1,
    });
    await settle(fixture);

    clickButton(fixture, 'Members');
    await settle(fixture);

    expect(entries(fixture)).toEqual([]);
    expect(text(fixture)).toContain('Loading entries…');
    expect(text(fixture)).not.toContain('Load older entries');
    list(http).flush({ entries: [], next: null });
  });

  // A filter changed while the last one was still loading: the late answer is not shown for it.
  it('ignores the answer for a filter that was changed meanwhile', async () => {
    const { fixture, http } = await render();
    const stale = list(http);

    clickButton(fixture, 'Settings');
    await settle(fixture);
    const current = list(http);
    current.flush({
      entries: [entry(2, '2026-11-13T09:15:00Z', 'invitation.created')],
      next: null,
    });
    stale.flush({
      entries: [entry(1, '2026-11-12T10:02:00Z', 'organization.created')],
      next: null,
    });
    await settle(fixture);

    expect(entries(fixture)).toHaveLength(1);
    expect(entries(fixture)[0]).toContain('invited');
  });

  it('loads older entries after the shown ones, and moves focus on once none are left', async () => {
    const { fixture, http } = await render();
    list(http).flush({
      entries: [entry(3, '2026-11-13T14:05:00Z', 'member.left')],
      next: 3,
    });
    await settle(fixture);
    findButton(fixture, 'Load older entries')!.focus();

    clickButton(fixture, 'Load older entries');
    await settle(fixture);
    const older = list(http);
    expect(param(older, 'before')).toBe('3');
    older.flush({
      entries: [
        entry(2, '2026-11-12T09:15:00Z', 'member.joined'),
        entry(1, '2026-11-12T08:00:00Z', 'organization.created'),
      ],
      next: null,
    });
    await settle(fixture);

    expect(entries(fixture)).toHaveLength(3);
    expect(text(fixture)).not.toContain('Load older entries');
    expect(document.activeElement?.id).toBe('entry-2');
  });

  it('tries again after a failure, with focus on the entries once they are there', async () => {
    const { fixture, http } = await render();
    list(http).flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    expect(text(fixture)).toContain('Something went wrong on our side.');

    clickButton(fixture, 'Try again');
    await settle(fixture);
    list(http).flush({ entries: [], next: null });
    await settle(fixture);

    expect(document.activeElement?.id).toBe('entries-empty');
  });

  // Folded into a bundle, an entry has no line of its own: focus goes to the bundle's.
  it('moves focus to the bundle that holds the entry, which stays unfolded as older ones join it', async () => {
    const { fixture, http } = await render();
    const upload = (position: number, time: string) =>
      entry(position, `2026-11-28T${time}:00Z`, 'document.uploaded', {
        targetId: `doc-${position}`,
        newValue: { fileName: `${position}.pdf` },
      });
    list(http).flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    clickButton(fixture, 'Try again');
    await settle(fixture);
    list(http).flush({ entries: [upload(4, '12:40'), upload(3, '12:39')], next: 3 });
    await settle(fixture);
    expect(document.activeElement?.id).toBe('bundle-4');

    clickButton(fixture, 'Show the 2 entries one by one');
    await settle(fixture);
    clickButton(fixture, 'Load older entries');
    await settle(fixture);
    list(http).flush({ entries: [upload(2, '12:38'), upload(1, '12:37')], next: null });
    await settle(fixture);

    expect(document.activeElement?.id).toBe('bundle-4');
    expect(findButton(fixture, 'Hide the single entries')).toBeDefined();
    expect(entries(fixture)).toHaveLength(5);
  });

  // Demoted meanwhile: the permissions are loaded again, so the navigation leaves the page out too.
  it('says so when the user may no longer read the log, after loading the permissions again', async () => {
    const { fixture, http } = await render();

    list(http).flush(null, { status: 403, statusText: 'Forbidden' });
    await settle(fixture);
    http
      .expectOne('/api/organizations')
      .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: ['VIEW_ORGANIZATION'] }]);
    await settle(fixture);
    answerSelectionIfAsked(http);
    await settle(fixture);

    expect(TestBed.inject(Organizations).can('VIEW_AUDIT_LOG')).toBe(false);
    expect(text(fixture)).toContain('Only owners and administrators read the audit log.');
    expect(text(fixture)).not.toContain('Try again');
    expect(text(fixture)).not.toContain('Export');
  });

  it('asks nothing of those who may not read the log', async () => {
    const { fixture, http } = await render(['VIEW_ORGANIZATION'], false);

    http.expectNone((request) => request.url.startsWith(LIST));
    expect(text(fixture)).toContain('Only owners and administrators read the audit log.');
    expect(text(fixture)).not.toContain('Check the chain');
  });

  it('says what a filter brought, for those who cannot see the list change', async () => {
    const { fixture, http } = await render();
    list(http).flush({ entries: [entry(1, '2026-11-12T10:02:00Z', 'member.left')], next: null });
    await settle(fixture);
    expect(status(fixture)).toBe('Entries shown: 1.');

    clickButton(fixture, 'Members');
    await settle(fixture);
    list(http).flush({ entries: [], next: null });
    await settle(fixture);

    expect(status(fixture)).toBe('No entries for this selection.');
  });

  // Loading a further page fails: what is shown stays, and so does the focused button.
  it('keeps the shown entries and the button when older entries fail to load', async () => {
    const { fixture, http } = await render();
    list(http).flush({ entries: [entry(3, '2026-11-13T14:05:00Z', 'member.left')], next: 3 });
    await settle(fixture);
    const button = findButton(fixture, 'Load older entries')!;
    button.focus();

    clickButton(fixture, 'Load older entries');
    await settle(fixture);
    list(http).flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);

    expect(entries(fixture)).toHaveLength(1);
    expect(text(fixture)).toContain('Something went wrong on our side.');
    expect(document.activeElement).toBe(findButton(fixture, 'Load older entries'));
  });

  // The period is fixed when chosen: a later page asks from the same moment, even past midnight.
  it('asks for older entries from the same start as the first page', async () => {
    vi.useFakeTimers({ now: new Date(2026, 10, 16, 23, 59), toFake: ['Date'] });
    try {
      const { fixture, http } = await render();
      const first = list(http);
      first.flush({ entries: [entry(3, '2026-11-13T14:05:00Z', 'member.left')], next: 3 });
      await settle(fixture);
      vi.setSystemTime(new Date(2026, 10, 17, 0, 1));

      clickButton(fixture, 'Load older entries');
      await settle(fixture);
      const older = list(http);

      expect(param(older, 'from')).toBe(param(first, 'from'));
      older.flush({ entries: [], next: null });
    } finally {
      vi.useRealTimers();
    }
  });

  // A filter changed while older entries were loading: focus does not jump into the new list.
  it('neither shows nor focuses older entries of a filter changed meanwhile', async () => {
    const { fixture, http } = await render();
    list(http).flush({ entries: [entry(3, '2026-11-13T14:05:00Z', 'member.left')], next: 3 });
    await settle(fixture);
    clickButton(fixture, 'Load older entries');
    await settle(fixture);
    const older = list(http);

    clickButton(fixture, 'Settings');
    await settle(fixture);
    list(http).flush({
      entries: [
        entry(5, '2026-11-14T09:00:00Z', 'invitation.created'),
        entry(4, '2026-11-14T08:00:00Z', 'invitation.created'),
      ],
      next: null,
    });
    older.flush({ entries: [entry(2, '2026-11-12T09:15:00Z', 'member.joined')], next: null });
    await settle(fixture);

    expect(entries(fixture)).toHaveLength(2);
    expect(document.activeElement?.id).not.toBe('entry-4');
  });

  describe('check', () => {
    it('checks the chain only on request', async () => {
      const { fixture, http } = await render();
      list(http).flush({ entries: [], next: null });
      await settle(fixture);
      http.expectNone(`${LIST}/check`);
      expect(text(fixture)).toContain('Check whether every entry still matches its checksum');

      clickButton(fixture, 'Check the chain');
      await settle(fixture);
      expect(text(fixture)).toContain('Checking the entries…');
      http.expectOne(`${LIST}/check`).flush({
        checkedAt: '2026-11-13T14:10:00Z',
        checkedUpTo: 42,
        firstBroken: null,
      });
      await settle(fixture);

      // A consistent chain, not an unchanged or complete one (ADR 0027).
      expect(text(fixture)).toContain(
        'Consistent: every entry up to no. 42 matches its checksum and the entry before it. Checked on Nov 13, 2026, 2:10:00 PM.',
      );
      expect(text(fixture)).not.toMatch(/unchanged|complete/i);
    });

    it('names the first entry that does not match', async () => {
      const { fixture, http } = await render();
      list(http).flush({ entries: [], next: null });

      clickButton(fixture, 'Check the chain');
      await settle(fixture);
      http.expectOne(`${LIST}/check`).flush({
        checkedAt: '2026-11-13T14:10:00Z',
        checkedUpTo: 42,
        firstBroken: 7,
      });
      await settle(fixture);

      expect(text(fixture)).toContain(
        'Entry no. 7 does not match its checksum or the entry before it.',
      );
    });

    it('says when there is nothing to check yet', async () => {
      const { fixture, http } = await render();
      list(http).flush({ entries: [], next: null });

      clickButton(fixture, 'Check the chain');
      await settle(fixture);
      http.expectOne(`${LIST}/check`).flush({
        checkedAt: '2026-11-13T14:10:00Z',
        checkedUpTo: null,
        firstBroken: null,
      });
      await settle(fixture);

      expect(text(fixture)).toContain('No entries to check yet.');
    });

    it('says how long to wait once the checks of the hour are used up', async () => {
      const { fixture, http } = await render();
      list(http).flush({ entries: [], next: null });

      clickButton(fixture, 'Check the chain');
      await settle(fixture);
      http
        .expectOne(`${LIST}/check`)
        .flush(null, { status: 429, statusText: 'Too Many', headers: { 'Retry-After': '600' } });
      await settle(fixture);

      expect(text(fixture)).toContain('Please try again in 10 minutes.');
    });
  });

  describe('export', () => {
    let links: HTMLAnchorElement[];
    beforeEach(() => {
      links = [];
      // jsdom has no object URLs.
      URL.createObjectURL = vi.fn(() => 'blob:export');
      URL.revokeObjectURL = vi.fn();
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        links.push(this);
      });
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('exports with the filters shown, under the name the backend gives, then shows its entry', async () => {
      const { fixture, http } = await render();
      list(http).flush({ entries: [], next: null });
      clickButton(fixture, 'Settings');
      await settle(fixture);
      list(http).flush({ entries: [], next: null });

      clickButton(fixture, 'Export');
      await settle(fixture);
      const exported = http.expectOne((request) => request.url === `${LIST}/export`);
      expect(exported.request.method).toBe('POST');
      expect(param(exported, 'area')).toBe('organization,analysis,audit_log');
      expect(param(exported, 'from') !== null).toBe(true);
      exported.flush(new Blob(['id,tenant_id\r\n']), {
        headers: {
          'Content-Disposition': 'attachment; filename="audit-log-2026-11-16-up-to-42.csv"',
        },
      });
      await settle(fixture);

      expect(links.map((link) => link.download)).toEqual(['audit-log-2026-11-16-up-to-42.csv']);
      const newest = list(http);
      expect(param(newest, 'area')).toBe('organization,analysis,audit_log');
      expect(param(newest, 'before')).toBeNull();
    });

    // The pages loaded below stay; the export's own entry joins at the top.
    it("adds the export's entry above the entries already loaded", async () => {
      const { fixture, http } = await render();
      list(http).flush({ entries: [entry(2, '2026-11-13T09:15:00Z', 'member.left')], next: 2 });
      await settle(fixture);
      clickButton(fixture, 'Load older entries');
      await settle(fixture);
      list(http).flush({
        entries: [
          entry(1, '2026-11-12T10:02:00Z', 'organization.created', {
            newValue: { name: 'Muster GmbH' },
          }),
        ],
        next: null,
      });
      await settle(fixture);

      clickButton(fixture, 'Export');
      await settle(fixture);
      expect(text(fixture)).toContain('Exporting…');
      http.expectOne((request) => request.url === `${LIST}/export`).flush(new Blob(['']));
      await settle(fixture);
      list(http).flush({
        entries: [
          entry(3, '2026-11-13T15:00:00Z', 'audit_log.exported'),
          entry(2, '2026-11-13T09:15:00Z', 'member.left'),
        ],
        next: 2,
      });
      await settle(fixture);

      expect(entries(fixture).map((shown) => shown.split(' | ')[2])).toEqual([
        'Anna Neumann exported the audit log. · Owner · no. 3',
        'Anna Neumann left the organization. · Owner · no. 2',
        'Anna Neumann created Muster GmbH. · Owner · no. 1',
      ]);
    });

    // Some browsers read the file only after the click has returned.
    it('frees the downloaded file only later', async () => {
      const { fixture, http } = await render();
      list(http).flush({ entries: [], next: null });
      clickButton(fixture, 'Export');
      await settle(fixture);
      // Only now: the tests' own waiting runs on timers as well.
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      http.expectOne((request) => request.url === `${LIST}/export`).flush(new Blob(['']));
      await vi.advanceTimersByTimeAsync(1);
      expect(URL.revokeObjectURL).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(60_000);

      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:export');
    });

    it('asks for a shorter period when the export would hold too many entries', async () => {
      const { fixture, http } = await render();
      list(http).flush({ entries: [], next: null });

      clickButton(fixture, 'Export');
      await settle(fixture);
      http
        .expectOne((request) => request.url === `${LIST}/export`)
        .flush(null, { status: 422, statusText: 'Unprocessable Content' });
      await settle(fixture);

      expect(text(fixture)).toContain('Choose a shorter period');
      expect(links).toEqual([]);
    });

    it('says how long to wait once the exports of the hour are used up', async () => {
      const { fixture, http } = await render();
      list(http).flush({ entries: [], next: null });

      clickButton(fixture, 'Export');
      await settle(fixture);
      http
        .expectOne((request) => request.url === `${LIST}/export`)
        .flush(null, { status: 429, statusText: 'Too Many', headers: { 'Retry-After': '60' } });
      await settle(fixture);

      expect(text(fixture)).toContain('You have exported often in the last hour.');
    });
  });
});

describe('periodStart', () => {
  it('starts 30 days ago at midnight, at the start of the year, or not at all', () => {
    const now = new Date(2026, 10, 16, 15, 30);

    expect(periodStart('last-30-days', now)).toEqual(new Date(2026, 9, 18));
    expect(periodStart('this-year', now)).toEqual(new Date(2026, 0, 1));
    expect(periodStart('all', now)).toBeUndefined();
  });
});
