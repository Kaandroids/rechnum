import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Session } from '../auth/session';
import {
  accessToken,
  authPageProviders,
  clickButton,
  findButton,
  settle,
  signIn,
  type,
} from '../auth/testing';
import { Organizations } from './organizations';
import { answerSelection, organization } from './testing';
import { Invitation } from './invitation';

describe('Invitation', () => {
  async function open(url: string, signedIn = false) {
    TestBed.configureTestingModule({
      providers: [
        ...authPageProviders,
        provideRouter(
          [{ path: 'invitations', component: Invitation }],
          withComponentInputBinding(),
        ),
        // The expiry below is UTC; without this it would shift with the machine's time zone.
        { provide: DATE_PIPE_DEFAULT_OPTIONS, useValue: { timezone: 'UTC' } },
      ],
    });
    if (signedIn) {
      await signIn();
    }
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, Invitation);
    const http = TestBed.inject(HttpTestingController);
    const root = harness.routeNativeElement as HTMLElement;
    const main = () => root.querySelector('main')!.textContent!.replace(/\s+/g, ' ');
    const aside = () => root.querySelector('aside')!.textContent!.replace(/\s+/g, ' ');
    return { harness, http, root, main, aside };
  }

  const preview = {
    organizationName: 'Muster GmbH',
    email: 'moritz@muster.de',
    role: 'ACCOUNTANT',
    hasAccount: false,
    expiresAt: '2026-11-21T12:00:00Z',
  };

  it('shows who invites whom with which role, what it may do and until when', async () => {
    const { harness, http, main, aside } = await open('/invitations?token=abc');

    const request = http.expectOne('/api/invitations/preview');
    request.flush(preview);
    await settle();
    harness.detectChanges();

    expect(request.request.body).toEqual({ token: 'abc' });
    expect(main()).toContain('Muster GmbH invites you.');
    // Read out once it replaces the loading text.
    expect(document.activeElement?.tagName).toBe('H1');
    expect(main()).toContain('As Accountant, for moritz@muster.de.');
    expect(main()).toContain('Work with invoices.');
    expect(main()).toContain('The link works until Nov 21, 2026, 12:00 PM.');
    // The picture on the right shows the invitation instead of the sample invoice.
    expect(aside()).toContain('Your role: Accountant');
    expect(aside()).toContain('Link valid until Nov 21, 2026, 12:00 PM');
    expect(aside()).not.toContain('Beispiel GmbH');
  });

  it('says the link no longer works when the backend does not know it', async () => {
    const { harness, http, main, root, aside } = await open('/invitations?token=used');

    http
      .expectOne('/api/invitations/preview')
      .flush(null, { status: 404, statusText: 'Not Found' });
    await settle();
    harness.detectChanges();

    expect(main()).toContain('This link no longer works');
    expect(document.activeElement?.textContent?.trim()).toBe('This link no longer works');
    expect(root.querySelector('a[href="/login"]')?.textContent?.trim()).toBe('Go to sign in');
    // Without an invitation to show, the right side keeps the sample invoice, not an empty panel.
    expect(aside()).toContain('Beispiel GmbH');
  });

  // A token cut short, as when a mail program breaks the link, is refused as malformed.
  it('says the same for a link the backend refuses as malformed', async () => {
    const { harness, http, main } = await open('/invitations?token=cut');

    http
      .expectOne('/api/invitations/preview')
      .flush(null, { status: 400, statusText: 'Bad Request' });
    await settle();
    harness.detectChanges();

    expect(main()).toContain('This link no longer works');
    expect(main()).not.toContain('Try again');
  });

  it('says the same for a link without a token, without asking the backend', async () => {
    const { http, main } = await open('/invitations');

    http.expectNone('/api/invitations/preview');
    expect(main()).toContain('This link no longer works');
  });

  it('sends a signed-in user back into rechnum from a link that no longer works', async () => {
    const { harness, http, root } = await open('/invitations?token=used', true);

    http
      .expectOne('/api/invitations/preview')
      .flush(null, { status: 404, statusText: 'Not Found' });
    await settle();
    harness.detectChanges();

    const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('a'));
    expect(
      links.find((link) => link.textContent?.trim() === 'Go to rechnum')?.getAttribute('href'),
    ).toBe('/');
  });

  it('offers to try again, keeps the button while it retries and then moves focus to the invitation', async () => {
    const { harness, http, main } = await open('/invitations?token=abc');
    http
      .expectOne('/api/invitations/preview')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    harness.detectChanges();
    expect(main()).toContain('Something went wrong on our side.');
    const button = findButton(harness.fixture, 'Try again')!;
    button.focus();

    clickButton(harness.fixture, 'Try again');
    harness.detectChanges();
    expect(button.isConnected).toBe(true);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    clickButton(harness.fixture, 'Try again');
    http.expectOne('/api/invitations/preview').flush(preview);
    await settle();
    harness.detectChanges();
    await settle();

    expect(main()).toContain('Muster GmbH invites you.');
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('loads another invitation when its link is opened on the page', async () => {
    const { harness, http, main } = await open('/invitations?token=a');
    http.expectOne('/api/invitations/preview').flush(preview);
    await settle();
    harness.detectChanges();

    await harness.navigateByUrl('/invitations?token=b');
    const request = http.expectOne('/api/invitations/preview');
    request.flush({ ...preview, organizationName: 'Zeta AG' });
    await settle();
    harness.detectChanges();

    expect(request.request.body).toEqual({ token: 'b' });
    expect(main()).toContain('Zeta AG invites you.');
  });

  it('says how long to wait after too many attempts', async () => {
    const { harness, http, main } = await open('/invitations?token=abc');

    http.expectOne('/api/invitations/preview').flush(null, {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { 'Retry-After': '600' },
    });
    await settle();
    harness.detectChanges();

    expect(main()).toContain('Too many attempts. Please try again in 10 minutes.');
  });

  it('leaves out what a role may do when this client does not know the role', async () => {
    const { harness, http, root } = await open('/invitations?token=abc');

    http.expectOne('/api/invitations/preview').flush({ ...preview, role: 'AUDITOR' });
    await settle();
    harness.detectChanges();

    const paragraphs = Array.from(root.querySelectorAll('main p'));
    expect(paragraphs.some((p) => p.textContent?.trim() === '')).toBe(false);
    expect(root.querySelector('aside .h-px')).toBeNull();
  });

  it('wraps a long name or address on a narrow screen instead of cutting it', async () => {
    const { harness, http, root } = await open('/invitations?token=abc');

    http.expectOne('/api/invitations/preview').flush(preview);
    await settle();
    harness.detectChanges();

    expect(root.querySelector('main h1')?.classList).toContain('break-words');
    expect(
      Array.from(root.querySelectorAll('main strong')).find((s) => s.textContent?.includes('@'))
        ?.classList,
    ).toContain('break-all');
  });

  /** Signed in, with the invitation for moritz@muster.de loaded. */
  async function signedInAs(email: string | null) {
    const page = await open('/invitations?token=abc', true);
    // Only the way into the app is held back: these tests have no route for it.
    const router = TestBed.inject(Router);
    const navigateByUrl = router.navigateByUrl.bind(router);
    const navigate = vi.spyOn(router, 'navigateByUrl').mockImplementation((url, extras) => {
      const path = typeof url === 'string' ? url : router.serializeUrl(url);
      return path === '/' || path.startsWith('/login')
        ? Promise.resolve(true)
        : navigateByUrl(url, extras);
    });
    const navigatedTo = () =>
      navigate.mock.calls.map(([url]) =>
        typeof url === 'string' ? url : router.serializeUrl(url),
      );
    page.http.expectOne('/api/invitations/preview').flush({ ...preview, hasAccount: true });
    const account = page.http.expectOne('/api/account');
    if (email) {
      account.flush({ email, firstName: 'Moritz', lastName: 'Schulz' });
    } else {
      account.flush(null, { status: 503, statusText: 'Unavailable' });
    }
    await settle();
    page.harness.detectChanges();
    const click = async (text: string) => {
      clickButton(page.harness.fixture, text);
      page.harness.detectChanges();
      await settle();
      page.harness.detectChanges();
    };
    return { ...page, navigate, navigatedTo, click };
  }

  it('lets the invited account accept and opens the organization', async () => {
    const { http, main, navigate, click } = await signedInAs('moritz@muster.de');
    expect(main()).toContain(
      'You are signed in as Moritz Schulz. Once you accept, you work in Muster GmbH straight away.',
    );

    await click('Accept invitation');
    const accept = http.expectOne('/api/invitations/accept');
    expect(accept.request.body).toEqual({ token: 'abc' });
    accept.flush(organization('org-7', 'Muster GmbH'));
    await settle();
    answerSelection('org-7');
    await settle();

    expect(
      TestBed.inject(Organizations)
        .all()
        .map((o) => o.id),
    ).toContain('org-7');
    expect(TestBed.inject(Session).organizationId()).toBe('org-7');
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('accepts once, however often the button is pressed', async () => {
    const { harness, http } = await signedInAs('moritz@muster.de');

    clickButton(harness.fixture, 'Accept invitation');
    clickButton(harness.fixture, 'Accept invitation');
    await settle();

    expect(http.match('/api/invitations/accept')).toHaveLength(1);
  });

  it('tells another signed-in account so, signs it out and lets the invited one sign in', async () => {
    localStorage.setItem(
      'rechnum.recent-organizations',
      JSON.stringify({ user: 'user-1', ids: ['org-1'] }),
    );
    const { harness, http, main, navigatedTo, click } = await signedInAs('anna@muster.de');
    expect(main()).toContain(
      'This invitation is for moritz@muster.de. You are signed in as anna@muster.de.',
    );
    // Long addresses wrap instead of running out of the notice on a narrow screen.
    expect(harness.routeNativeElement?.querySelector('ui-alert strong')?.classList).toContain(
      'break-all',
    );
    expect(findButton(harness.fixture, 'Accept invitation')).toBeUndefined();

    await click('Sign out and continue with the right address');
    http.expectOne('/api/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
    await settle();

    expect(TestBed.inject(Session).authenticated()).toBe(false);
    // Forgotten like on every sign-out (GDPR).
    expect(localStorage.getItem('rechnum.recent-organizations')).toBeNull();
    expect(navigatedTo()).toContain('/login?returnUrl=%2Finvitations%3Ftoken%3Dabc');
  });

  it('keeps focus on the sign-out button when signing out fails', async () => {
    const { harness, http, main, navigatedTo, click } = await signedInAs('anna@muster.de');
    const button = findButton(harness.fixture, 'Sign out and continue with the right address')!;
    button.focus();

    await click('Sign out and continue with the right address');
    http.expectOne('/api/auth/logout').flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    harness.detectChanges();
    await settle();

    expect(main()).toContain('Something went wrong on our side.');
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-disabled')).toBeNull();
    expect(navigatedTo()).toEqual([]);
  });

  it('says the link no longer works when the invitation was used meanwhile', async () => {
    const { harness, http, main, click } = await signedInAs('moritz@muster.de');

    await click('Accept invitation');
    http.expectOne('/api/invitations/accept').flush(null, { status: 404, statusText: 'Not Found' });
    await settle();
    harness.detectChanges();

    expect(main()).toContain('This link no longer works');
  });

  it('takes the backend at its word when it says the invitation is for another account', async () => {
    const { harness, http, main, click } = await signedInAs(null);

    await click('Accept invitation');
    http.expectOne('/api/invitations/accept').flush(null, { status: 403, statusText: 'Forbidden' });
    await settle();
    harness.detectChanges();

    expect(main()).toContain(
      'This invitation is for another email address than the one you are signed in with.',
    );
    expect(
      findButton(harness.fixture, 'Sign out and continue with the right address'),
    ).toBeDefined();
    expect(findButton(harness.fixture, 'Accept invitation')).toBeUndefined();
  });

  it('moves focus to signing out when the backend refuses the account', async () => {
    const { harness, http, click } = await signedInAs('moritz@muster.de');
    findButton(harness.fixture, 'Accept invitation')!.focus();

    await click('Accept invitation');
    http.expectOne('/api/invitations/accept').flush(null, { status: 403, statusText: 'Forbidden' });
    await settle();
    harness.detectChanges();
    await settle();

    expect(document.activeElement?.textContent?.trim()).toBe(
      'Sign out and continue with the right address',
    );
  });

  it('says so when the account is already a member', async () => {
    const { harness, http, main, click } = await signedInAs('moritz@muster.de');

    await click('Accept invitation');
    http.expectOne('/api/invitations/accept').flush(null, { status: 409, statusText: 'Conflict' });
    await settle();
    harness.detectChanges();

    expect(main()).toContain('You are already a member of Muster GmbH.');
    // Nothing left to accept: the way into the app instead.
    expect(findButton(harness.fixture, 'Accept invitation')).toBeUndefined();
    const links = Array.from(harness.routeNativeElement!.querySelectorAll('main a'));
    expect(
      links.find((link) => link.textContent?.trim() === 'Go to rechnum')?.getAttribute('href'),
    ).toBe('/');
  });

  it('keeps an organization joined after the session changed out of the list', async () => {
    const { http, click } = await signedInAs('moritz@muster.de');
    await click('Accept invitation');
    const accept = http.expectOne('/api/invitations/accept');

    TestBed.inject(Session).end();
    accept.flush(organization('org-7', 'Muster GmbH'));
    await settle();

    expect(TestBed.inject(Organizations).all()).toEqual([]);
    http.expectNone('/api/auth/organization');
  });

  it('opens the organization on a second try without joining twice', async () => {
    const { harness, http, main, navigate, click } = await signedInAs('moritz@muster.de');
    await click('Accept invitation');
    http.expectOne('/api/invitations/accept').flush(organization('org-7', 'Muster GmbH'));
    await settle();
    http
      .expectOne('/api/auth/organization')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    harness.detectChanges();
    expect(main()).toContain('You have joined Muster GmbH, but we could not open it.');

    await click('Accept invitation');
    http.expectNone('/api/invitations/accept');
    answerSelection('org-7');
    await settle();

    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('does not open the organization when another invitation was opened meanwhile', async () => {
    const { harness, http, navigate, click } = await signedInAs('moritz@muster.de');
    await click('Accept invitation');
    const accept = http.expectOne('/api/invitations/accept');

    await harness.navigateByUrl('/invitations?token=other');
    const other = http.expectOne('/api/invitations/preview');
    accept.flush(organization('org-7', 'Muster GmbH'));
    await settle();

    http.expectNone('/api/auth/organization');
    expect(navigate).not.toHaveBeenCalledWith('/');
    // The new invitation can be accepted.
    other.flush({ ...preview, hasAccount: true });
    await settle();
    harness.detectChanges();
    await click('Accept invitation');
    expect(http.expectOne('/api/invitations/accept').request.body).toEqual({ token: 'other' });
  });

  it('offers a signed-out invitee with an account to sign in and come back', async () => {
    const { harness, http, main } = await open('/invitations?token=abc');

    http.expectOne('/api/invitations/preview').flush({ ...preview, hasAccount: true });
    await settle();
    harness.detectChanges();

    expect(main()).toContain(
      'This address already has an account. Sign in, and you come back here to accept the invitation.',
    );
    const links = Array.from(harness.routeNativeElement!.querySelectorAll('main a'));
    expect(links.find((link) => link.textContent?.trim() === 'Sign in')?.getAttribute('href')).toBe(
      '/login?returnUrl=%2Finvitations%3Ftoken%3Dabc',
    );
  });

  it('offers no sign-in when the address has no account yet', async () => {
    const { harness, http, main } = await open('/invitations?token=abc');

    http.expectOne('/api/invitations/preview').flush(preview);
    await settle();
    harness.detectChanges();

    expect(main()).toContain('Muster GmbH invites you.');
    expect(main()).not.toContain('Sign in');
  });

  /** The open confirmation: its text, and a press on one of its buttons. */
  function dialog() {
    const element = document.querySelector<HTMLElement>('ui-confirm-dialog');
    return {
      text: element?.textContent?.replace(/\s+/g, ' ').trim(),
      press: (label: string) =>
        Array.from(element!.querySelectorAll('button'))
          .find((button) => button.textContent?.trim() === label)!
          .click(),
    };
  }

  // Outside the shell too: nothing of an ended session stays on screen.
  it('closes its question the moment the session ends', async () => {
    const { http, click } = await signedInAs('moritz@muster.de');

    await click('Decline');
    expect(dialog().text).toContain('Decline the invitation?');
    TestBed.inject(Session).end();

    expect(document.querySelector('ui-confirm-dialog')).toBeNull();
    http.expectNone('/api/invitations/decline');
  });

  it('declines after asking, says so and leaves the way into rechnum', async () => {
    const { harness, http, main, click } = await signedInAs('moritz@muster.de');

    await click('Decline');
    expect(dialog().text).toContain('Decline the invitation?');
    expect(dialog().text).toContain(
      'Muster GmbH sees that you declined. The link stops working; to join later, you need a new invitation.',
    );
    http.expectNone('/api/invitations/decline');
    dialog().press('Decline');
    await settle();
    const request = http.expectOne('/api/invitations/decline');
    expect(request.request.body).toEqual({ token: 'abc' });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    harness.detectChanges();
    await settle();

    expect(main()).toContain('Invitation declined');
    expect(main()).toContain('Muster GmbH sees that you declined. The link no longer works.');
    expect(document.activeElement?.textContent?.trim()).toBe('Invitation declined');
    const links = Array.from(harness.routeNativeElement!.querySelectorAll('main a'));
    expect(links.some((link) => link.textContent?.trim() === 'Go to rechnum')).toBe(true);
  });

  it('keeps the invitation when declining is cancelled', async () => {
    const { harness, http, main, click } = await signedInAs('moritz@muster.de');

    await click('Decline');
    dialog().press('Cancel');
    await settle();
    harness.detectChanges();

    http.expectNone('/api/invitations/decline');
    expect(main()).toContain('Accept invitation');
  });

  it('lets a signed-out invitee decline without an account', async () => {
    const { harness, http, main } = await open('/invitations?token=abc');
    http.expectOne('/api/invitations/preview').flush(preview);
    await settle();
    harness.detectChanges();

    clickButton(harness.fixture, 'Decline invitation');
    await settle();
    dialog().press('Decline');
    await settle();
    http
      .expectOne('/api/invitations/decline')
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    harness.detectChanges();

    expect(main()).toContain('Invitation declined');
    // Nowhere to go without an account.
    expect(harness.routeNativeElement!.querySelectorAll('main a')).toHaveLength(1);
  });

  it('offers a signed-out invitee with an account to decline as well', async () => {
    const { harness, http } = await open('/invitations?token=abc');
    http.expectOne('/api/invitations/preview').flush({ ...preview, hasAccount: true });
    await settle();
    harness.detectChanges();

    expect(findButton(harness.fixture, 'Decline invitation')).toBeDefined();
  });

  it('says the link no longer works when the invitation was answered meanwhile', async () => {
    const { harness, http, main, click } = await signedInAs('moritz@muster.de');

    await click('Decline');
    dialog().press('Decline');
    await settle();
    http
      .expectOne('/api/invitations/decline')
      .flush(null, { status: 404, statusText: 'Not Found' });
    await settle();
    harness.detectChanges();

    expect(main()).toContain('This link no longer works');
  });

  it('keeps the invitation and says why when declining fails', async () => {
    const { harness, http, main, click } = await signedInAs('moritz@muster.de');

    await click('Decline');
    dialog().press('Decline');
    await settle();
    http
      .expectOne('/api/invitations/decline')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    harness.detectChanges();

    expect(main()).toContain('Something went wrong on our side.');
    expect(findButton(harness.fixture, 'Decline')?.getAttribute('aria-disabled')).toBeNull();
  });

  it('opens one confirmation however often Decline is pressed', async () => {
    const { harness } = await signedInAs('moritz@muster.de');

    clickButton(harness.fixture, 'Decline');
    harness.detectChanges();
    clickButton(harness.fixture, 'Decline');
    await settle();

    expect(document.querySelectorAll('ui-confirm-dialog')).toHaveLength(1);
    dialog().press('Cancel');
    await settle();
    harness.detectChanges();
    // Usable again once the question is answered.
    expect(findButton(harness.fixture, 'Decline')?.getAttribute('aria-disabled')).toBeNull();
  });

  it('offers no decline once the account has joined but the organization did not open', async () => {
    const { harness, http, click } = await signedInAs('moritz@muster.de');
    await click('Accept invitation');
    http.expectOne('/api/invitations/accept').flush(organization('org-7', 'Muster GmbH'));
    await settle();
    http
      .expectOne('/api/auth/organization')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    harness.detectChanges();

    expect(findButton(harness.fixture, 'Accept invitation')).toBeDefined();
    expect(findButton(harness.fixture, 'Decline')).toBeUndefined();
  });

  it('says what went wrong when declining fails for another reason', async () => {
    const { harness, http, main } = await open('/invitations?token=abc');
    http.expectOne('/api/invitations/preview').flush(preview);
    await settle();
    harness.detectChanges();

    clickButton(harness.fixture, 'Decline invitation');
    await settle();
    dialog().press('Decline');
    await settle();
    http.expectOne('/api/invitations/decline').flush(null, { status: 409, statusText: 'Conflict' });
    await settle();
    harness.detectChanges();

    // Not the messages that belong to accepting.
    expect(main()).not.toContain('already a member');
    expect(main()).toContain('Decline invitation');
    expect(harness.routeNativeElement!.querySelector('ui-alert')).not.toBeNull();
  });

  it('leaves a signed-out invitee with an account the way to sign in after declining', async () => {
    const { harness, http, aside } = await open('/invitations?token=abc');
    http.expectOne('/api/invitations/preview').flush({ ...preview, hasAccount: true });
    await settle();
    harness.detectChanges();

    clickButton(harness.fixture, 'Decline invitation');
    await settle();
    dialog().press('Decline');
    await settle();
    http
      .expectOne('/api/invitations/decline')
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    harness.detectChanges();

    const links = Array.from(harness.routeNativeElement!.querySelectorAll('main a'));
    expect(
      links.find((link) => link.textContent?.trim() === 'Go to sign in')?.getAttribute('href'),
    ).toBe('/login');
    // The invitation card would say the link is still valid.
    expect(aside()).not.toContain('Link valid until');
  });

  /** Signed out, with the invitation for an address that has no account yet. */
  async function newInvitee() {
    const page = await open('/invitations?token=abc');
    const router = TestBed.inject(Router);
    const navigateByUrl = router.navigateByUrl.bind(router);
    const navigate = vi.spyOn(router, 'navigateByUrl').mockImplementation((url, extras) => {
      const path = typeof url === 'string' ? url : router.serializeUrl(url);
      return path === '/' || path.startsWith('/login')
        ? Promise.resolve(true)
        : navigateByUrl(url, extras);
    });
    page.http.expectOne('/api/invitations/preview').flush(preview);
    await settle();
    page.harness.detectChanges();
    const fixture = page.harness.fixture;
    const createAccount = async (first: string, last: string, password: string) => {
      type(fixture, 'input[autocomplete="given-name"]', first);
      type(fixture, 'input[autocomplete="family-name"]', last);
      type(fixture, 'input[autocomplete="new-password"]', password);
      clickButton(fixture, 'Create account and join');
      await settle();
      page.harness.detectChanges();
    };
    return { ...page, navigate, createAccount };
  }

  it('lets a new invitee create the account, signs them in and opens the organization', async () => {
    const { http, main, navigate, createAccount } = await newInvitee();
    expect(main()).toContain(
      'This address has no account yet. Create it now, and you join straight away.',
    );

    await createAccount('  Moritz ', ' Schulz ', 'correct horse battery');
    const register = http.expectOne('/api/invitations/register');
    expect(register.request.body).toEqual({
      token: 'abc',
      firstName: 'Moritz',
      lastName: 'Schulz',
      password: 'correct horse battery',
    });
    register.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    // The backend set the refresh cookie; the access token comes with a refresh.
    http
      .expectOne('/api/auth/refresh')
      .flush({ accessToken: accessToken('user-9'), expiresIn: 900 });
    await settle();

    expect(TestBed.inject(Session).userId()).toBe('user-9');
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('asks for the names and a long enough password before creating the account', async () => {
    const { harness, http, main, createAccount } = await newInvitee();

    await createAccount(' ', 'Schulz', 'correct horse battery');
    expect(main()).toContain('Enter your first name.');
    await createAccount('Moritz', 'Schulz', 'too short');

    // Not the hint, which says the same: the password's own error.
    expect(
      harness
        .routeNativeElement!.querySelector('input[autocomplete="new-password"]')
        ?.getAttribute('aria-invalid'),
    ).toBe('true');
    http.expectNone('/api/invitations/register');
  });

  it('switches to signing in and takes focus there when the address got an account meanwhile', async () => {
    const { harness, http, main, createAccount } = await newInvitee();

    await createAccount('Moritz', 'Schulz', 'correct horse battery');
    http
      .expectOne('/api/invitations/register')
      .flush(null, { status: 409, statusText: 'Conflict' });
    await settle();
    harness.detectChanges();
    await settle();

    expect(main()).toContain('This address already has an account. Sign in');
    expect(findButton(harness.fixture, 'Create account and join')).toBeUndefined();
    expect(document.activeElement?.textContent?.trim()).toBe('Sign in');
    // Said once, by the page itself, not again in an alert.
    expect(harness.routeNativeElement!.querySelector('ui-alert')).toBeNull();
  });

  it('offers to sign in after declining once the address got an account meanwhile', async () => {
    const { harness, http, main, createAccount } = await newInvitee();
    await createAccount('Moritz', 'Schulz', 'correct horse battery');
    http
      .expectOne('/api/invitations/register')
      .flush(null, { status: 409, statusText: 'Conflict' });
    await settle();
    harness.detectChanges();

    clickButton(harness.fixture, 'Decline invitation');
    await settle();
    dialog().press('Decline');
    await settle();
    http
      .expectOne('/api/invitations/decline')
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    harness.detectChanges();

    expect(main()).toContain('Invitation declined');
    expect(main()).toContain('Go to sign in');
  });

  it('says the link no longer works when the invitation was answered meanwhile', async () => {
    const { harness, http, main, createAccount } = await newInvitee();

    await createAccount('Moritz', 'Schulz', 'correct horse battery');
    http
      .expectOne('/api/invitations/register')
      .flush(null, { status: 404, statusText: 'Not Found' });
    await settle();
    harness.detectChanges();

    expect(main()).toContain('This link no longer works');
  });

  it('shows a failure once, above the form', async () => {
    const { harness, http, main, createAccount } = await newInvitee();

    await createAccount('Moritz', 'Schulz', 'correct horse battery');
    http
      .expectOne('/api/invitations/register')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    harness.detectChanges();

    expect(main()).toContain('Something went wrong on our side.');
    expect(harness.routeNativeElement!.querySelectorAll('ui-alert')).toHaveLength(1);
  });

  it('says the account is ready and offers to sign in when the session cannot be taken up', async () => {
    const { harness, http, main, navigate, createAccount } = await newInvitee();

    await createAccount('Moritz', 'Schulz', 'correct horse battery');
    http
      .expectOne('/api/invitations/register')
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    http.expectOne('/api/auth/refresh').flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();
    harness.detectChanges();
    await settle();

    expect(navigate).not.toHaveBeenCalledWith('/');
    expect(main()).toContain('Your account is ready.');
    expect(main()).toContain('You are a member of Muster GmbH. Sign in to open it.');
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('takes up the new session even when the page was left meanwhile', async () => {
    const { harness, http, navigate, createAccount } = await newInvitee();
    await createAccount('Moritz', 'Schulz', 'correct horse battery');
    const register = http.expectOne('/api/invitations/register');

    harness.fixture.destroy();
    register.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    http
      .expectOne('/api/auth/refresh')
      .flush({ accessToken: accessToken('user-9'), expiresIn: 900 });
    await settle();

    expect(TestBed.inject(Session).userId()).toBe('user-9');
    expect(navigate).not.toHaveBeenCalledWith('/');
  });

  it('forgets the organization the tab remembers from an earlier session', async () => {
    sessionStorage.setItem(
      'rechnum.organization',
      JSON.stringify({ user: 'user-1', organizationId: 'org-1' }),
    );
    const { http, createAccount } = await newInvitee();

    await createAccount('Moritz', 'Schulz', 'correct horse battery');
    http
      .expectOne('/api/invitations/register')
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle();

    expect(http.expectOne('/api/auth/refresh').request.body).toEqual({ organizationId: null });
    sessionStorage.clear();
  });

  it('keeps the button focusable while the account is being created', async () => {
    const { harness, createAccount } = await newInvitee();

    await createAccount('Moritz', 'Schulz', 'correct horse battery');

    const button = findButton(harness.fixture, 'Create account and join')!;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
  });

  it('starts the form empty for another invitation opened on the page', async () => {
    const { harness, http } = await newInvitee();
    type(harness.fixture, 'input[autocomplete="given-name"]', 'Moritz');
    type(harness.fixture, 'input[autocomplete="new-password"]', 'correct horse battery');

    await harness.navigateByUrl('/invitations?token=other');
    http.expectOne('/api/invitations/preview').flush({ ...preview, email: 'lea@muster.de' });
    await settle();
    harness.detectChanges();

    const root = harness.routeNativeElement!;
    expect(root.querySelector<HTMLInputElement>('input[autocomplete="given-name"]')?.value).toBe(
      '',
    );
    expect(root.querySelector<HTMLInputElement>('input[autocomplete="new-password"]')?.value).toBe(
      '',
    );
  });
});
