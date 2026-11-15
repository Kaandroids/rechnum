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
  async function render(permissions: Permission[] = ['VIEW_ORGANIZATION', 'VIEW_AUDIT_LOG']) {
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
    http.expectOne('/api/organizations/current/members').flush(members);
    return { fixture, http };
  }

  function list(http: HttpTestingController): TestRequest {
    return http.expectOne((request) => request.url === LIST);
  }

  // Each part of an entry as it is read out: time, avatar, what happened, the role, the area.
  function entries(fixture: ComponentFixture<unknown>): string[] {
    const clean = (element: Element) => element.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('li')).map((item) =>
      Array.from(item.children)
        .flatMap((part) => (part.tagName === 'DIV' ? Array.from(part.children) : [part]))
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
      (day) => day.textContent?.trim() ?? '',
    );
  }

  async function choose(fixture: ComponentFixture<unknown>, id: string, value: string) {
    const select = (fixture.nativeElement as HTMLElement).querySelector<HTMLSelectElement>(
      `#${id}`,
    )!;
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await settle(fixture);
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

    expect(days(fixture)).toEqual(['Friday, November 13, 2026', 'Thursday, November 12, 2026']);
    expect(entries(fixture)).toEqual([
      '2:05 PM | AN | Anna Neumann changed the role of Lea Koch from Accountant to Administrator. | as Owner | Members',
      '9:15 AM | AN | Anna Neumann invited m.schulz@muster.de. | as Owner | Invitations',
      '10:02 AM | AN | Anna Neumann created Muster GmbH. | as Owner | Organization',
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
      '9:15 AM | ? | extern@steuer-beispiel.de declined the invitation. | invited person, without an account | Invitations',
      '4:30 PM | ? | A deleted account removed a deleted account. | as Administrator | Members',
    ]);
    expect(text(fixture)).not.toContain('Anna');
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
      expect(param(first, 'from')).toBe(new Date(2026, 9, 17).toISOString());
      expect(param(first, 'size')).toBe('50');
      first.flush({ entries: [], next: null });
      await settle(fixture);
      expect(text(fixture)).toContain('No entries for this selection.');

      clickButton(fixture, 'Members');
      await settle(fixture);
      const byArea = list(http);
      expect(param(byArea, 'area')).toBe('member');
      expect(findButton(fixture, 'Members')!.getAttribute('aria-pressed')).toBe('true');
      byArea.flush({ entries: [], next: null });

      await choose(fixture, 'log-person', 'user-3');
      const byPerson = list(http);
      expect(param(byPerson, 'actor')).toBe('user-3');
      expect(param(byPerson, 'area')).toBe('member');
      byPerson.flush({ entries: [], next: null });

      await choose(fixture, 'log-period', 'all');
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

    const options = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('#log-person option'),
    ).map((option) => option.textContent?.trim());
    expect(options).toEqual(['All people', 'anna@muster.de', 'Lea Koch']);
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

    clickButton(fixture, 'Invitations');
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

    expect(document.activeElement?.id).toBe('entries-heading');
  });

  it('says so when the user may no longer read the log, after finding out with a fresh token', async () => {
    const { fixture, http } = await render();

    list(http).flush(null, { status: 403, statusText: 'Forbidden' });
    await settle(fixture);
    http
      .expectOne('/api/auth/refresh')
      .flush({ accessToken: accessToken('user-1', 'org-1'), expiresIn: 900 });
    await settle(fixture);

    expect(text(fixture)).toContain('Only owners and administrators read the audit log.');
  });

  describe('check', () => {
    it('checks the chain only on request', async () => {
      const { fixture, http } = await render();
      list(http).flush({ entries: [], next: null });
      await settle(fixture);
      http.expectNone(`${LIST}/check`);
      expect(text(fixture)).toContain('Check whether every entry still matches its checksum');

      clickButton(fixture, 'Check now');
      await settle(fixture);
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

      clickButton(fixture, 'Check now');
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

      clickButton(fixture, 'Check now');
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

      clickButton(fixture, 'Check now');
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
    afterEach(() => vi.restoreAllMocks());

    it('exports with the filters shown, under the name the backend gives, then shows its entry', async () => {
      const { fixture, http } = await render();
      list(http).flush({ entries: [], next: null });
      clickButton(fixture, 'Invitations');
      await settle(fixture);
      list(http).flush({ entries: [], next: null });

      clickButton(fixture, 'Export');
      await settle(fixture);
      const exported = http.expectOne((request) => request.url === `${LIST}/export`);
      expect(exported.request.method).toBe('POST');
      expect(param(exported, 'area')).toBe('invitation');
      expect(param(exported, 'from') !== null).toBe(true);
      exported.flush(new Blob(['id,tenant_id\r\n']), {
        headers: {
          'Content-Disposition': 'attachment; filename="audit-log-2026-11-16-up-to-42.csv"',
        },
      });
      await settle(fixture);

      expect(links.map((link) => link.download)).toEqual(['audit-log-2026-11-16-up-to-42.csv']);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:export');
      expect(param(list(http), 'area')).toBe('invitation');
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

    expect(periodStart('last-30-days', now)).toEqual(new Date(2026, 9, 17));
    expect(periodStart('this-year', now)).toEqual(new Date(2026, 0, 1));
    expect(periodStart('all', now)).toBeUndefined();
  });
});
