import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { authPageProviders, clickButton, findButton, settle, signIn } from '../auth/testing';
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
});
