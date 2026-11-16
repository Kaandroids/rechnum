import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { CompleteRegistration } from './complete-registration';
import { Session } from './session';
import {
  accessToken,
  authPageProviders,
  clickButton,
  findButton,
  settle,
  signIn,
  text,
  type,
} from './testing';

describe('CompleteRegistration', () => {
  afterEach(() => sessionStorage.clear());

  function render(token?: string) {
    TestBed.configureTestingModule({ providers: authPageProviders });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(CompleteRegistration);
    fixture.componentRef.setInput('token', token);
    fixture.detectChanges();
    return { fixture, http: TestBed.inject(HttpTestingController), navigate };
  }

  /** The page with the form, for the address the link was sent to. */
  async function ready(token = 'link-token') {
    const page = render(token);
    page.http.expectOne('/api/auth/registration-preview').flush({ email: 'anna@muster.de' });
    await settle(page.fixture);
    return page;
  }

  function fill(
    fixture: ComponentFixture<unknown>,
    password: string,
    first = 'Anna',
    last = 'Neumann',
  ) {
    type(fixture, 'input[autocomplete="given-name"]', first);
    type(fixture, 'input[autocomplete="family-name"]', last);
    type(fixture, 'input[autocomplete="new-password"]', password);
  }

  it('shows the address the account is for before the password is chosen', async () => {
    const page = render('link-token');
    expect(text(page.fixture)).toContain('Loading…');
    expect(page.fixture.nativeElement.querySelector('input')).toBeNull();

    const request = page.http.expectOne('/api/auth/registration-preview');
    request.flush({ email: 'anna@muster.de' });
    await settle(page.fixture);
    await settle(page.fixture);

    expect(request.request.body).toEqual({ token: 'link-token' });
    expect(text(page.fixture)).toContain('For anna@muster.de. If this is not your address');
    // Read out once it replaces the loading text.
    expect(document.activeElement?.textContent?.trim()).toBe('Set up your account');
  });

  it('creates the account, signs the user in and opens rechnum', async () => {
    // The tab worked in another account's organization before.
    sessionStorage.setItem(
      'rechnum.organization',
      JSON.stringify({ user: 'user-1', organizationId: 'org-1' }),
    );
    const { fixture, http, navigate } = await ready();

    fill(fixture, 'correct horse battery', '  Anna ', ' Neumann  ');
    clickButton(fixture, 'Create account');
    await settle(fixture);
    const request = http.expectOne('/api/auth/complete-registration');
    expect(request.request.body).toEqual({
      token: 'link-token',
      firstName: 'Anna',
      lastName: 'Neumann',
      password: 'correct horse battery',
    });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    // The backend set the refresh cookie; the access token comes with a refresh.
    const refresh = http.expectOne('/api/auth/refresh');
    expect(refresh.request.body).toEqual({ organizationId: null });
    refresh.flush({ accessToken: accessToken('user-9'), expiresIn: 900 });
    await settle(fixture);

    expect(TestBed.inject(Session).userId()).toBe('user-9');
    expect(TestBed.inject(Session).organizationId()).toBeNull();
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('signs out another account this browser is signed in to before creating the new one', async () => {
    const { fixture, http } = await ready();
    await signIn('user-1');

    fill(fixture, 'correct horse battery');
    clickButton(fixture, 'Create account');
    // Ended on the server, so its refresh cookie, replaced next, does not stay valid unseen.
    const logout = http.expectOne('/api/auth/logout');
    http.expectNone('/api/auth/complete-registration');
    logout.flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    http
      .expectOne('/api/auth/complete-registration')
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    http
      .expectOne('/api/auth/refresh')
      .flush({ accessToken: accessToken('user-9'), expiresIn: 900 });
    await settle(fixture);

    expect(TestBed.inject(Session).userId()).toBe('user-9');
  });

  it('offers to sign in when the new session cannot be taken up', async () => {
    const { fixture, http, navigate } = await ready();

    fill(fixture, 'correct horse battery');
    clickButton(fixture, 'Create account');
    await settle(fixture);
    http
      .expectOne('/api/auth/complete-registration')
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    http.expectOne('/api/auth/refresh').flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle(fixture);
    await settle(fixture);

    expect(navigate).not.toHaveBeenCalled();
    expect(text(fixture)).toContain('Your account is ready.');
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('rejects a password that is too short', async () => {
    const { fixture, http } = await ready();

    fill(fixture, 'too short');
    clickButton(fixture, 'Create account');
    await settle(fixture);
    await fixture.whenStable();

    http.expectNone('/api/auth/complete-registration');
    expect(text(fixture)).toContain('Use at least 12 characters.');
  });

  it('asks for both names, not blank and not longer than the backend keeps', async () => {
    const { fixture, http } = await ready();

    fill(fixture, 'correct horse battery', '   ', 'x'.repeat(101));
    clickButton(fixture, 'Create account');
    await settle(fixture);
    await fixture.whenStable();

    http.expectNone('/api/auth/complete-registration');
    expect(text(fixture)).toContain('Enter your first name.');
    expect(text(fixture)).toContain('Use at most 100 characters.');
  });

  it('takes a name of only invisible characters as empty, as the backend does', async () => {
    const { fixture, http } = await ready();

    fill(fixture, 'correct horse battery', '​⁠', 'Neumann');
    clickButton(fixture, 'Create account');
    await settle(fixture);
    await fixture.whenStable();

    http.expectNone('/api/auth/complete-registration');
    expect(text(fixture)).toContain('Enter your first name.');
  });

  it('tells assistive technology that both names are required', async () => {
    const { fixture } = await ready();
    const root = fixture.nativeElement as HTMLElement;

    for (const name of ['given-name', 'family-name']) {
      expect(root.querySelector(`input[autocomplete="${name}"]`)?.hasAttribute('required')).toBe(
        true,
      );
    }
  });

  it('counts characters, not code units, so a name with emoji or rare letters fits', async () => {
    const { fixture, http } = await ready();

    // 100 characters, 200 UTF-16 code units: the backend counts code points as well.
    fill(fixture, 'correct horse battery', 'Anna', '𝔄'.repeat(100));
    clickButton(fixture, 'Create account');
    await settle(fixture);

    http.expectOne('/api/auth/complete-registration');
  });

  it('refuses control characters in a name', async () => {
    const { fixture, http } = await ready();

    fill(fixture, 'correct horse battery', 'Anna\u0007', 'Neumann');
    clickButton(fixture, 'Create account');
    await settle(fixture);
    await fixture.whenStable();

    http.expectNone('/api/auth/complete-registration');
    expect(text(fixture)).toContain('Use only letters, spaces and punctuation.');
  });

  it('refuses a name that begins as a formula', async () => {
    const { fixture, http } = await ready();

    fill(fixture, 'correct horse battery', 'Anna', '@SUM(1)');
    clickButton(fixture, 'Create account');
    await settle(fixture);
    await fixture.whenStable();

    http.expectNone('/api/auth/complete-registration');
    expect(text(fixture)).toContain(
      'Must not begin with an equals sign (=), plus (+), minus (-) or at sign (@), also after spaces.',
    );
  });

  it('explains that the link no longer works when the backend does not know it', async () => {
    const { fixture, http } = render('used-token');

    http
      .expectOne('/api/auth/registration-preview')
      .flush(null, { status: 400, statusText: 'Bad Request' });
    await settle(fixture);
    await settle(fixture);

    expect(text(fixture)).toContain('This link no longer works');
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('explains the same when the link is used up while the form is open', async () => {
    const { fixture, http } = await ready();

    fill(fixture, 'correct horse battery');
    clickButton(fixture, 'Create account');
    await settle(fixture);
    http
      .expectOne('/api/auth/complete-registration')
      .flush(null, { status: 400, statusText: 'Bad Request' });
    await settle(fixture);

    expect(text(fixture)).toContain('This link no longer works');
    http.expectNone('/api/auth/refresh');
  });

  it('explains that the link no longer works when it has no token', () => {
    const { fixture, http } = render(undefined);

    http.expectNone('/api/auth/registration-preview');
    expect(text(fixture)).toContain('This link no longer works');
  });

  it('offers to try again when the address cannot be loaded, and keeps the button meanwhile', async () => {
    const { fixture, http } = render('link-token');
    http
      .expectOne('/api/auth/registration-preview')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    expect(text(fixture)).toContain('Something went wrong on our side.');
    const button = findButton(fixture, 'Try again')!;

    clickButton(fixture, 'Try again');
    fixture.detectChanges();
    expect(button.isConnected).toBe(true);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    http.expectOne('/api/auth/registration-preview').flush({ email: 'anna@muster.de' });
    await settle(fixture);

    expect(text(fixture)).toContain('For anna@muster.de.');
  });

  it('shows the address of the link opened last, not of an answer that arrives late', async () => {
    const { fixture, http } = render('first-token');
    const first = http.expectOne('/api/auth/registration-preview');

    fixture.componentRef.setInput('token', 'second-token');
    fixture.detectChanges();
    http.expectOne('/api/auth/registration-preview').flush({ email: 'lea@muster.de' });
    await settle(fixture);
    first.flush({ email: 'anna@muster.de' });
    await settle(fixture);

    expect(text(fixture)).toContain('For lea@muster.de.');
  });

  it('does not open rechnum when the user left the page before the session was taken up', async () => {
    const { fixture, http, navigate } = await ready();

    fill(fixture, 'correct horse battery');
    clickButton(fixture, 'Create account');
    await settle(fixture);
    http
      .expectOne('/api/auth/complete-registration')
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    fixture.destroy();
    http
      .expectOne('/api/auth/refresh')
      .flush({ accessToken: accessToken('user-9'), expiresIn: 900 });
    await settle();

    // Signed in all the same, but where the user went stays.
    expect(TestBed.inject(Session).userId()).toBe('user-9');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('ignores the address when it arrives after the page is gone', async () => {
    const { fixture, http } = render('link-token');
    const request = http.expectOne('/api/auth/registration-preview');

    fixture.destroy();
    request.flush({ email: 'anna@muster.de' });
    // A focus scheduled on the destroyed page would throw here.
    await settle();
  });

  it('keeps the page of a link opened meanwhile when the answer for the earlier one fails', async () => {
    const { fixture, http } = await ready('first-token');
    fill(fixture, 'correct horse battery');
    clickButton(fixture, 'Create account');
    await settle(fixture);
    const completion = http.expectOne('/api/auth/complete-registration');

    fixture.componentRef.setInput('token', 'second-token');
    fixture.detectChanges();
    http.expectOne('/api/auth/registration-preview').flush({ email: 'lea@muster.de' });
    await settle(fixture);
    completion.flush(null, { status: 400, statusText: 'Bad Request' });
    await settle(fixture);

    expect(text(fixture)).toContain('For lea@muster.de.');
    expect(text(fixture)).not.toContain('This link no longer works');
  });

  it('keeps the retry busy while it runs, even when an answer for an earlier link arrives', async () => {
    const { fixture, http } = render('first-token');
    const first = http.expectOne('/api/auth/registration-preview');
    fixture.componentRef.setInput('token', 'second-token');
    fixture.detectChanges();
    http
      .expectOne('/api/auth/registration-preview')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    clickButton(fixture, 'Try again');
    fixture.detectChanges();

    first.flush({ email: 'anna@muster.de' });
    await settle(fixture);

    expect(findButton(fixture, 'Try again')?.getAttribute('aria-disabled')).toBe('true');
    http.expectOne('/api/auth/registration-preview');
  });

  it('keeps the retry busy while it runs, even when a failure for an earlier link arrives', async () => {
    const { fixture, http } = render('first-token');
    const first = http.expectOne('/api/auth/registration-preview');
    fixture.componentRef.setInput('token', 'second-token');
    fixture.detectChanges();
    http
      .expectOne('/api/auth/registration-preview')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    clickButton(fixture, 'Try again');
    fixture.detectChanges();

    first.flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);

    expect(findButton(fixture, 'Try again')?.getAttribute('aria-disabled')).toBe('true');
    http.expectOne('/api/auth/registration-preview');
  });

  it('names the page and reads the message out again when a retry fails the same way', async () => {
    const { fixture, http } = render('link-token');
    http
      .expectOne('/api/auth/registration-preview')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('h1')?.textContent?.trim()).toBe('Set up your account');

    clickButton(fixture, 'Try again');
    fixture.detectChanges();
    // Gone while it retries, so the alert that comes back is announced.
    expect(root.querySelector('ui-alert')).toBeNull();
    http
      .expectOne('/api/auth/registration-preview')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);

    expect(root.querySelector('ui-alert')?.textContent).toContain(
      'Something went wrong on our side.',
    );
  });
});
