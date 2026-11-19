import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { HttpTestingController } from '@angular/common/http/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Member, Permission } from '../api';
import { authPageProviders, clickButton, findButton, settle, signIn, text } from '../auth/testing';
import { Members } from './members';
import { Organizations } from './organizations';
import { answerSelection, organization } from './testing';

function member(
  userId: string,
  email: string,
  role: Member.RoleEnum,
  joinedAt: string,
  name: Pick<Member, 'firstName' | 'lastName'> = {},
): Member {
  return { userId, email, role, joinedAt, ...name };
}

// jsdom does no layout: the tests say when the table region changed size.
let observers: (() => void)[];
beforeEach(() => {
  observers = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly notify: () => void) {}
      observe() {
        observers.push(this.notify);
      }
      disconnect() {
        observers = observers.filter((notify) => notify !== this.notify);
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('Members', () => {
  async function render(permissions: Permission[] = ['VIEW_ORGANIZATION']) {
    TestBed.configureTestingModule({
      // The dates below are UTC; without this they would shift with the machine's time zone.
      providers: [
        ...authPageProviders,
        { provide: DATE_PIPE_DEFAULT_OPTIONS, useValue: { timezone: 'UTC' } },
      ],
    });
    await signIn('user-2');
    const http = TestBed.inject(HttpTestingController);
    const selected = TestBed.inject(Organizations).selectAny();
    http
      .expectOne('/api/organizations')
      .flush([{ ...organization('org-1', 'Muster GmbH'), permissions }]);
    await Promise.resolve();
    answerSelection('org-1', 'user-2');
    await selected;
    const fixture = TestBed.createComponent(Members);
    fixture.detectChanges();
    const rows = () =>
      Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr')).map((row) =>
        Array.from(row.querySelectorAll('td')).map((cell) =>
          cell.textContent?.replace(/\s+/g, ' ').trim(),
        ),
      );
    return { fixture, http, rows };
  }

  it('lists the members owners first, with role and the date they joined', async () => {
    const { fixture, http, rows } = await render();

    http.expectOne('/api/organizations/current/members').flush([
      member('user-1', 'anna@muster.de', 'OWNER', '2026-10-03T09:00:00Z'),
      member('user-3', 'tobias@muster.de', 'VIEWER', '2026-10-05T09:00:00Z', {
        firstName: 'Tobias',
        lastName: 'Weber',
      }),
      member('user-2', 'lea@muster.de', 'ADMIN', '2026-10-12T09:00:00Z'),
      member('user-4', 'jonas@muster.de', 'OWNER', '2026-10-20T09:00:00Z'),
    ]);
    await settle(fixture);

    // Avatar letters, name or else email, the email below a name, and the user's own badge.
    // Without the right to manage members, only leaving: the page says why (#182).
    expect(rows()).toEqual([
      ['Aanna@muster.de', 'Owner', 'Oct 3, 2026', ''],
      ['Jjonas@muster.de', 'Owner', 'Oct 20, 2026', ''],
      ['Llea@muster.deYou', 'Administrator', 'Oct 12, 2026', 'Leave'],
      ['TWTobias Webertobias@muster.de', 'Read-only', 'Oct 5, 2026', ''],
    ]);
    expect(text(fixture)).toContain('Owners and administrators can manage members.');
    expect(text(fixture)).toContain('4 members');
    expect(text(fixture)).toContain('The organization always needs at least one owner.');
  });

  it('explains that the last owner has to name another before leaving', async () => {
    const { fixture, http } = await render();

    http
      .expectOne('/api/organizations/current/members')
      .flush([member('user-2', 'lea@muster.de', 'OWNER', '2026-10-12T09:00:00Z')]);
    await settle(fixture);

    expect(text(fixture)).toContain('1 member');
    expect(text(fixture)).toContain(
      'The organization needs at least one owner: make another member an owner before the last one leaves.',
    );
  });

  it('lets the keyboard scroll the table when it is too wide, and skips it otherwise', async () => {
    const { fixture, http } = await render();
    http.expectOne('/api/organizations/current/members').flush([]);
    await settle(fixture);
    const region = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      '[role="region"]',
    )!;
    const resize = (scrollWidth: number, clientWidth: number) => {
      Object.defineProperty(region, 'scrollWidth', { value: scrollWidth, configurable: true });
      Object.defineProperty(region, 'clientWidth', { value: clientWidth, configurable: true });
      observers.forEach((notify) => notify());
      fixture.detectChanges();
    };

    resize(1000, 1000);
    expect(region.hasAttribute('tabindex')).toBe(false);

    resize(720, 340);
    expect(region.getAttribute('tabindex')).toBe('0');
    expect(region.getAttribute('aria-labelledby')).toBe('members-heading');
    // One landmark with that name, not the section around it as well.
    expect(
      (fixture.nativeElement as HTMLElement).querySelectorAll(
        '[aria-labelledby="members-heading"]',
      ),
    ).toHaveLength(1);
  });

  it('says it is loading until the members arrive', async () => {
    const { fixture, http } = await render();

    expect(text(fixture)).toContain('Loading members…');

    http.expectOne('/api/organizations/current/members').flush([]);
    await settle(fixture);
    expect(text(fixture)).not.toContain('Loading members…');
  });

  it('offers to try again, keeps the button while it retries and then moves focus to the list', async () => {
    const { fixture, http, rows } = await render();
    http
      .expectOne('/api/organizations/current/members')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    expect(text(fixture)).toContain('We could not load the members.');
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      'button',
    )!;
    button.focus();

    clickButton(fixture, 'Try again');
    fixture.detectChanges();
    expect(button.isConnected).toBe(true);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    clickButton(fixture, 'Try again');
    http
      .expectOne('/api/organizations/current/members')
      .flush([member('user-2', 'lea@muster.de', 'OWNER', '2026-10-12T12:00:00Z')]);
    await settle(fixture);
    await settle(fixture);

    expect(text(fixture)).not.toContain('We could not load the members.');
    expect(rows()).toHaveLength(1);
    expect(document.activeElement?.id).toBe('members-heading');
  });

  it('lets a fresh token find out when the user was removed, instead of offering to try again', async () => {
    const { fixture, http } = await render();

    http
      .expectOne('/api/organizations/current/members')
      .flush(null, { status: 403, statusText: 'Forbidden' });
    await settle();

    http.expectOne('/api/auth/refresh');
    fixture.detectChanges();
    expect(text(fixture)).not.toContain('We could not load the members.');
  });

  describe('inviting', () => {
    const inviteButton = (fixture: ComponentFixture<Members>) =>
      findButton(fixture, 'Invite member');

    it('is offered only to those who may manage members', async () => {
      const viewer = await render(['VIEW_ORGANIZATION']);
      expect(inviteButton(viewer.fixture)).toBeUndefined();
      // Open invitations too: whom the organization invited is for those who manage members.
      viewer.http.expectNone('/api/organizations/current/invitations');
      expect(viewer.fixture.nativeElement.querySelector('app-open-invitations')).toBeNull();
      TestBed.resetTestingModule();

      const admin = await render(['VIEW_ORGANIZATION', 'MANAGE_MEMBERS']);
      expect(inviteButton(admin.fixture)).toBeDefined();
      admin.fixture.detectChanges();
      expect(admin.fixture.nativeElement.querySelector('app-open-invitations')).not.toBeNull();
    });

    it('says the invitation went out and returns focus to the button', async () => {
      const { fixture, http } = await render(['VIEW_ORGANIZATION', 'MANAGE_MEMBERS']);
      http.expectOne('/api/organizations/current/members').flush([]);
      await settle(fixture);
      inviteButton(fixture)!.click();
      await settle(fixture);
      const email = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
        'app-invite-member input',
      )!;
      email.value = 'lea@muster.de';
      email.dispatchEvent(new Event('input'));

      // The live region is there before the notice, so its text is read out.
      const notice = (fixture.nativeElement as HTMLElement).querySelector('#invite-notice')!;
      expect(notice.getAttribute('aria-live')).toBe('polite');
      clickButton(fixture, 'Send invitation');
      await settle(fixture);
      http
        .expectOne({ method: 'POST', url: '/api/organizations/current/invitations' })
        .flush(null, { status: 202, statusText: 'Accepted' });
      await settle(fixture);
      await settle(fixture);

      // The list of open invitations loads again and shows the new one.
      const lists = http.match({ method: 'GET', url: '/api/organizations/current/invitations' });
      expect(lists).toHaveLength(2);
      lists[1].flush([
        {
          id: 'inv-1',
          email: 'lea@muster.de',
          role: 'ACCOUNTANT',
          expiresAt: '2999-11-21T12:00:00Z',
          createdAt: '2026-11-14T12:00:00Z',
        },
      ]);
      await settle(fixture);
      expect(
        (fixture.nativeElement as HTMLElement).querySelector('app-open-invitations li')
          ?.textContent,
      ).toContain('lea@muster.de');
      expect(notice.isConnected).toBe(true);
      expect(notice.textContent).toContain('We have sent an invitation to lea@muster.de.');
      expect((fixture.nativeElement as HTMLElement).querySelector('app-invite-member')).toBeNull();
      expect(document.activeElement).toBe(inviteButton(fixture));
    });

    it('returns focus to the button when the form is cancelled', async () => {
      const { fixture } = await render(['VIEW_ORGANIZATION', 'MANAGE_MEMBERS']);
      inviteButton(fixture)!.click();
      await settle(fixture);

      clickButton(fixture, 'Cancel');
      await settle(fixture);
      await settle(fixture);

      expect((fixture.nativeElement as HTMLElement).querySelector('app-invite-member')).toBeNull();
      expect(document.activeElement).toBe(inviteButton(fixture));
    });

    it('closes the form when the user may no longer invite', async () => {
      const { fixture, http } = await render(['VIEW_ORGANIZATION', 'MANAGE_MEMBERS']);
      inviteButton(fixture)!.click();
      await settle(fixture);

      const reload = TestBed.inject(Organizations).selectAny();
      http
        .expectOne('/api/organizations')
        .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: ['VIEW_ORGANIZATION'] }]);
      await reload;
      await settle(fixture);

      expect((fixture.nativeElement as HTMLElement).querySelector('app-invite-member')).toBeNull();
    });
  });

  describe('removing and leaving', () => {
    const anna = member('user-1', 'anna@muster.de', 'OWNER', '2026-10-03T09:00:00Z', {
      firstName: 'Anna',
      lastName: 'Neumann',
    });
    const jonas = member('user-4', 'jonas@muster.de', 'OWNER', '2026-10-20T09:00:00Z');
    const lea = member('user-2', 'lea@muster.de', 'ADMIN', '2026-10-12T09:00:00Z');
    const tobias = member('user-3', 'tobias@muster.de', 'VIEWER', '2026-10-05T09:00:00Z', {
      firstName: 'Tobias',
      lastName: 'Weber',
    });
    const ADMIN: Permission[] = ['VIEW_ORGANIZATION', 'MANAGE_MEMBERS'];
    const OWNER: Permission[] = [...ADMIN, 'MANAGE_OWNERS'];

    async function page(permissions: Permission[], members: Member[]) {
      const rendered = await render(permissions);
      rendered.http.expectOne('/api/organizations/current/members').flush(members);
      if (permissions.includes('MANAGE_MEMBERS')) {
        rendered.http.expectOne('/api/organizations/current/invitations').flush([]);
      }
      await settle(rendered.fixture);
      const root = rendered.fixture.nativeElement as HTMLElement;
      const button = (label: string) =>
        root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
      const dialog = () =>
        document.querySelector('ui-confirm-dialog')?.textContent?.replace(/\s+/g, ' ');
      const press = (label: string) =>
        Array.from(document.querySelectorAll<HTMLButtonElement>('ui-confirm-dialog button'))
          .find((b) => b.textContent?.trim() === label)!
          .click();
      return { ...rendered, root, button, dialog, press };
    }

    it('lets an administrator remove others but not owners', async () => {
      const { button } = await page(ADMIN, [anna, jonas, lea, tobias]);

      expect(button('Remove Tobias Weber')).not.toBeNull();
      expect(button('Remove Anna Neumann')).toBeNull();
      expect(button('Remove jonas@muster.de')).toBeNull();
    });

    it('lets an owner remove owners, but never the last one', async () => {
      const both = await page(OWNER, [anna, jonas, lea, tobias]);
      expect(both.button('Remove Anna Neumann')).not.toBeNull();
      TestBed.resetTestingModule();

      const last = await page(OWNER, [anna, lea, tobias]);
      expect(last.button('Remove Anna Neumann')).toBeNull();
    });

    it('removes after asking, says so and moves focus to the list', async () => {
      const { fixture, http, button, dialog, press, rows } = await page(ADMIN, [anna, lea, tobias]);
      button('Remove Tobias Weber')!.focus();

      button('Remove Tobias Weber')!.click();
      await settle(fixture);
      expect(dialog()).toContain('Remove Tobias Weber?');
      expect(dialog()).toContain('Tobias Weber loses access to Muster GmbH at once.');
      http.expectNone({ method: 'DELETE', url: '/api/organizations/current/members/user-3' });
      press('Remove');
      await settle(fixture);
      http
        .expectOne({ method: 'DELETE', url: '/api/organizations/current/members/user-3' })
        .flush(null, { status: 204, statusText: 'No Content' });
      await settle(fixture);
      http.expectOne('/api/organizations/current/members').flush([anna, lea]);
      await settle(fixture);
      await settle(fixture);

      expect(text(fixture)).toContain('Tobias Weber no longer has access to Muster GmbH.');
      expect(rows()).toHaveLength(2);
      expect(document.activeElement?.id).toBe('members-heading');
    });

    it('tells an owner being removed that they get an email', async () => {
      const { fixture, button, dialog } = await page(OWNER, [anna, jonas, lea]);

      button('Remove Anna Neumann')!.click();
      await settle(fixture);

      expect(dialog()).toContain('As an owner, Anna Neumann gets an email about it.');
    });

    it('keeps the member and focus when removing is cancelled or fails', async () => {
      const { fixture, http, button, press, root } = await page(ADMIN, [anna, lea, tobias]);
      const remove = button('Remove Tobias Weber')!;

      remove.click();
      await settle(fixture);
      press('Cancel');
      await settle(fixture);
      http.expectNone({ method: 'DELETE', url: '/api/organizations/current/members/user-3' });

      remove.focus();
      remove.click();
      await settle(fixture);
      press('Remove');
      await settle(fixture);
      http
        .expectOne({ method: 'DELETE', url: '/api/organizations/current/members/user-3' })
        .flush(null, { status: 409, statusText: 'Conflict' });
      await settle(fixture);
      http.expectOne('/api/organizations/current/members').flush([anna, lea, tobias]);
      await settle(fixture);
      await settle(fixture);

      expect(root.textContent).toContain('The organization needs another owner first');
      expect(document.activeElement).toBe(button('Remove Tobias Weber'));
      expect(button('Remove Tobias Weber')!.getAttribute('aria-disabled')).toBeNull();
    });

    it('says when the member to remove has left meanwhile', async () => {
      const { fixture, http, button, press, root } = await page(ADMIN, [anna, lea, tobias]);
      button('Remove Tobias Weber')!.focus();

      button('Remove Tobias Weber')!.click();
      await settle(fixture);
      press('Remove');
      await settle(fixture);
      http
        .expectOne({ method: 'DELETE', url: '/api/organizations/current/members/user-3' })
        .flush(null, { status: 404, statusText: 'Not Found' });
      await settle(fixture);
      http.expectOne('/api/organizations/current/members').flush([anna, lea]);
      await settle(fixture);
      await settle(fixture);

      expect(root.textContent).toContain('This member has left meanwhile.');
      expect(button('Remove Tobias Weber')).toBeNull();
      // Their button went with them: focus does not fall back to the page.
      expect(document.activeElement).not.toBe(document.body);
    });

    it('tells the last owner to name another before leaving, when the server says so', async () => {
      const { fixture, root, button, press } = await page(['VIEW_ORGANIZATION'], [anna, lea]);
      vi.spyOn(TestBed.inject(Organizations), 'leaveCurrent').mockRejectedValue(
        new HttpErrorResponse({ status: 409, statusText: 'Conflict' }),
      );

      button('Leave Muster GmbH')!.click();
      await settle(fixture);
      press('Leave');
      await settle(fixture);
      await settle(fixture);

      expect(root.querySelector('[aria-live="assertive"] ui-alert')?.textContent).toContain(
        'You are the last owner of Muster GmbH: make another member an owner before you leave.',
      );
    });

    it('lets a member leave after asking, leaving the next step to the shell', async () => {
      const { fixture, button, dialog, press } = await page(['VIEW_ORGANIZATION'], [anna, lea]);
      const leave = vi.spyOn(TestBed.inject(Organizations), 'leaveCurrent').mockResolvedValue();
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl');

      button('Leave Muster GmbH')!.click();
      await settle(fixture);
      expect(dialog()).toContain(
        'You lose access to Muster GmbH at once. You can only come back with a new invitation.',
      );
      expect(leave).not.toHaveBeenCalled();
      press('Leave');
      await settle(fixture);

      expect(leave).toHaveBeenCalled();
      // The shell opens another organization or the setup; the page does not pick one as well.
      expect(navigate).not.toHaveBeenCalled();
    });

    it('says why leaving was refused, in words for the user, and keeps focus', async () => {
      const { fixture, root, button, press } = await page(['VIEW_ORGANIZATION'], [anna, lea]);
      vi.spyOn(TestBed.inject(Organizations), 'leaveCurrent').mockRejectedValue(
        new HttpErrorResponse({ status: 404, statusText: 'Not Found' }),
      );
      const leave = button('Leave Muster GmbH')!;
      leave.focus();

      leave.click();
      await settle(fixture);
      press('Leave');
      await settle(fixture);
      await settle(fixture);

      // In a live region that is there from the start, so it is read out.
      expect(root.querySelector('[aria-live="assertive"] ui-alert')?.textContent).toContain(
        'You are no longer a member of Muster GmbH.',
      );
      expect(document.activeElement).toBe(leave);
    });

    it('loads the organizations again and hides removing when the right was lost', async () => {
      const { fixture, http, button, press } = await page(ADMIN, [anna, lea, tobias]);
      button('Remove Tobias Weber')!.focus();

      button('Remove Tobias Weber')!.click();
      await settle(fixture);
      press('Remove');
      await settle(fixture);
      http
        .expectOne({ method: 'DELETE', url: '/api/organizations/current/members/user-3' })
        .flush(null, { status: 403, statusText: 'Forbidden' });
      await settle(fixture);
      http
        .expectOne('/api/organizations')
        .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: ['VIEW_ORGANIZATION'] }]);
      await settle(fixture);
      http.expectOne('/api/organizations/current/members').flush([anna, lea, tobias]);
      await settle(fixture);
      await settle(fixture);

      expect(fixture.nativeElement.textContent).toContain(
        'You may no longer remove members of this organization.',
      );
      expect(button('Remove Tobias Weber')).toBeNull();
      // The focused button went: the list's heading takes focus.
      expect(document.activeElement?.id).toBe('members-heading');
    });

    it('moves focus to trying again when the list cannot be loaded after removing', async () => {
      const { fixture, http, button, press } = await page(ADMIN, [anna, lea, tobias]);
      button('Remove Tobias Weber')!.focus();

      button('Remove Tobias Weber')!.click();
      await settle(fixture);
      press('Remove');
      await settle(fixture);
      http
        .expectOne({ method: 'DELETE', url: '/api/organizations/current/members/user-3' })
        .flush(null, { status: 204, statusText: 'No Content' });
      await settle(fixture);
      http
        .expectOne('/api/organizations/current/members')
        .flush(null, { status: 503, statusText: 'Unavailable' });
      await settle(fixture);
      await settle(fixture);

      expect(document.activeElement?.textContent?.trim()).toBe('Try again');
    });

    it('offers no leaving to the last owner', async () => {
      const soleOwner: Member = { ...lea, role: 'OWNER' };
      const { button } = await page(OWNER, [soleOwner, tobias]);

      expect(button('Leave Muster GmbH')).toBeNull();
    });

    /** The role select of a member, and choosing in it as a user does. */
    function roleOf(root: HTMLElement, name: string) {
      const select = root.querySelector<HTMLSelectElement>(`select[aria-label="Role of ${name}"]`);
      return {
        select,
        options: () =>
          Array.from(select?.options ?? []).map((option) => option.textContent?.trim()),
        choose: (value: string) => {
          select!.value = value;
          select!.dispatchEvent(new Event('change'));
        },
        save: () =>
          root.querySelector<HTMLButtonElement>(`button[aria-label="Save the role of ${name}"]`),
      };
    }

    it('offers roles to change only where the user may, never for oneself or the last owner', async () => {
      // Two owners, so neither is kept by being the last one.
      const admin = await page(ADMIN, [anna, jonas, lea, tobias]);
      expect(roleOf(admin.root, 'Tobias Weber').options()).toEqual([
        'Administrator',
        'Accountant',
        'Read-only',
      ]);
      // Owners are for owners; the user's own role is not theirs to change.
      expect(roleOf(admin.root, 'Anna Neumann').select).toBeNull();
      expect(roleOf(admin.root, 'lea@muster.de').select).toBeNull();
      TestBed.resetTestingModule();

      const owner = await page(OWNER, [anna, jonas, lea, tobias]);
      expect(roleOf(owner.root, 'Tobias Weber').options()).toContain('Owner');
      expect(roleOf(owner.root, 'Anna Neumann').select).not.toBeNull();
      TestBed.resetTestingModule();

      const lastOwner = await page(OWNER, [anna, lea, tobias]);
      expect(roleOf(lastOwner.root, 'Anna Neumann').select).toBeNull();
      TestBed.resetTestingModule();

      const viewer = await page(['VIEW_ORGANIZATION'], [anna, lea, tobias]);
      expect(viewer.root.querySelector('tbody select')).toBeNull();
    });

    it('changes nothing while choosing, as arrow keys do, until the role is saved', async () => {
      const { fixture, http, root } = await page(ADMIN, [anna, lea, tobias]);
      const tobiasRole = roleOf(root, 'Tobias Weber');

      // Arrow keys on a closed select choose one role after the other.
      tobiasRole.choose('ACCOUNTANT');
      tobiasRole.choose('ADMIN');
      fixture.detectChanges();
      http.expectNone({ method: 'PUT', url: '/api/organizations/current/members/user-3/role' });
      expect(tobiasRole.save()).not.toBeNull();

      // Back to the member's role: nothing to save.
      tobiasRole.choose('VIEWER');
      fixture.detectChanges();
      expect(tobiasRole.save()).toBeNull();
    });

    it('changes the role once saved and says so, with focus back on the select', async () => {
      const { fixture, http, root } = await page(ADMIN, [anna, lea, tobias]);
      const tobiasRole = roleOf(root, 'Tobias Weber');

      tobiasRole.choose('ACCOUNTANT');
      fixture.detectChanges();
      tobiasRole.save()!.focus();
      tobiasRole.save()!.click();
      await settle(fixture);
      const request = http.expectOne({
        method: 'PUT',
        url: '/api/organizations/current/members/user-3/role',
      });
      expect(request.request.body).toEqual({ role: 'ACCOUNTANT' });
      request.flush({ ...tobias, role: 'ACCOUNTANT' });
      await settle(fixture);
      await settle(fixture);

      expect(text(fixture)).toContain('Tobias Weber is now Accountant.');
      expect(roleOf(root, 'Tobias Weber').select!.value).toBe('ACCOUNTANT');
      // Save went with the change.
      expect(roleOf(root, 'Tobias Weber').save()).toBeNull();
      expect(document.activeElement).toBe(roleOf(root, 'Tobias Weber').select);
    });

    it('keeps Save busy while another change is saved', async () => {
      const { fixture, root } = await page(ADMIN, [anna, lea, tobias]);
      roleOf(root, 'Tobias Weber').choose('ACCOUNTANT');
      fixture.detectChanges();
      roleOf(root, 'Tobias Weber').save()!.click();
      await settle(fixture);

      expect(roleOf(root, 'Tobias Weber').save()?.getAttribute('aria-disabled')).toBe('true');
    });

    it('asks before making someone an owner and keeps the choice prepared when cancelled', async () => {
      const { fixture, http, root, dialog, press } = await page(OWNER, [anna, lea, tobias]);

      roleOf(root, 'Tobias Weber').choose('OWNER');
      fixture.detectChanges();
      roleOf(root, 'Tobias Weber').save()!.click();
      await settle(fixture);
      expect(dialog()).toContain('Make Tobias Weber an owner?');
      expect(dialog()).toContain(
        'Tobias Weber may then do everything in Muster GmbH, also make and remove owners.',
      );
      press('Cancel');
      await settle(fixture);

      http.expectNone({ method: 'PUT', url: '/api/organizations/current/members/user-3/role' });
      expect(roleOf(root, 'Tobias Weber').save()?.getAttribute('aria-disabled')).toBeNull();
    });

    it('takes the new role into the list, e.g. a second owner frees the first', async () => {
      const { fixture, http, root, press } = await page(OWNER, [anna, lea, tobias]);
      expect(roleOf(root, 'Anna Neumann').select).toBeNull();

      roleOf(root, 'Tobias Weber').choose('OWNER');
      fixture.detectChanges();
      roleOf(root, 'Tobias Weber').save()!.click();
      await settle(fixture);
      press('Make owner');
      await settle(fixture);
      http
        .expectOne({ method: 'PUT', url: '/api/organizations/current/members/user-3/role' })
        .flush({ ...tobias, role: 'OWNER' });
      await settle(fixture);

      expect(roleOf(root, 'Anna Neumann').select).not.toBeNull();
      expect(text(fixture)).toContain('Tobias Weber is now Owner.');
    });

    it('tells that a demoted owner gets an email', async () => {
      const { fixture, http, root, dialog, press } = await page(OWNER, [anna, jonas, lea]);

      roleOf(root, 'Anna Neumann').choose('ADMIN');
      fixture.detectChanges();
      roleOf(root, 'Anna Neumann').save()!.click();
      await settle(fixture);
      expect(dialog()).toContain(
        'Anna Neumann is then no longer an owner of Muster GmbH and gets an email about it.',
      );
      press('Change role');
      await settle(fixture);

      expect(
        http.expectOne({ method: 'PUT', url: '/api/organizations/current/members/user-1/role' })
          .request.body,
      ).toEqual({ role: 'ADMIN' });
    });

    it('shows the role as it is when the change is refused', async () => {
      const { fixture, http, root } = await page(ADMIN, [anna, lea, tobias]);

      roleOf(root, 'Tobias Weber').choose('ADMIN');
      fixture.detectChanges();
      roleOf(root, 'Tobias Weber').save()!.click();
      await settle(fixture);
      http
        .expectOne({ method: 'PUT', url: '/api/organizations/current/members/user-3/role' })
        .flush(null, { status: 403, statusText: 'Forbidden' });
      await settle(fixture);
      http
        .expectOne('/api/organizations')
        .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: ['VIEW_ORGANIZATION'] }]);
      await settle(fixture);
      http.expectOne('/api/organizations/current/members').flush([anna, lea, tobias]);
      await settle(fixture);

      expect(root.textContent).toContain('You may no longer change roles in this organization.');
      // The right was lost: the role shows as text now.
      expect(roleOf(root, 'Tobias Weber').select).toBeNull();
    });

    it('changes back what the select shows when the change fails and stays', async () => {
      const { fixture, http, root } = await page(ADMIN, [anna, lea, tobias]);

      roleOf(root, 'Tobias Weber').choose('ADMIN');
      fixture.detectChanges();
      roleOf(root, 'Tobias Weber').save()!.click();
      await settle(fixture);
      http
        .expectOne({ method: 'PUT', url: '/api/organizations/current/members/user-3/role' })
        .flush(null, { status: 503, statusText: 'Unavailable' });
      await settle(fixture);

      http.expectOne('/api/organizations/current/members').flush([anna, lea, tobias]);
      await settle(fixture);
      expect(roleOf(root, 'Tobias Weber').select!.value).toBe('VIEWER');
      expect(roleOf(root, 'Tobias Weber').save()).toBeNull();
      expect(root.textContent).toContain('Something went wrong on our side.');
    });

    it('keeps a member with a role this client does not know removable, without a select', async () => {
      const auditor = { ...tobias, role: 'AUDITOR' } as unknown as Member;
      const { root, button } = await page(ADMIN, [anna, lea, auditor]);

      expect(button('Remove Tobias Weber')).not.toBeNull();
      expect(roleOf(root, 'Tobias Weber').select).toBeNull();
    });

    it('does nothing more once the page is gone after the right was lost', async () => {
      const { fixture, http, root } = await page(ADMIN, [anna, lea, tobias]);
      roleOf(root, 'Tobias Weber').choose('ADMIN');
      fixture.detectChanges();
      roleOf(root, 'Tobias Weber').save()!.click();
      await settle(fixture);
      http
        .expectOne({ method: 'PUT', url: '/api/organizations/current/members/user-3/role' })
        .flush(null, { status: 403, statusText: 'Forbidden' });
      await settle(fixture);

      // Loading the rights moves the tab elsewhere, and the page goes.
      fixture.destroy();
      http.expectOne('/api/organizations').flush([organization('org-2', 'Zeta AG')]);
      await settle();
      answerSelection('org-2', 'user-2');
      await settle();

      http.expectNone('/api/organizations/current/members');
    });
  });
});
