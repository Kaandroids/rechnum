import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CompleteRegistration } from './complete-registration';
import { authPageProviders, clickButton, text, type } from './testing';

describe('CompleteRegistration', () => {
  function render(token?: string) {
    TestBed.configureTestingModule({ providers: authPageProviders });
    const fixture = TestBed.createComponent(CompleteRegistration);
    fixture.componentRef.setInput('token', token);
    fixture.detectChanges();
    return { fixture, http: TestBed.inject(HttpTestingController) };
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

  it('creates the account with the name and the token from the link', async () => {
    const { fixture, http } = render('link-token');

    fill(fixture, 'correct horse battery', '  Anna ', ' Neumann  ');
    clickButton(fixture, 'Create account');
    const request = http.expectOne('/api/auth/complete-registration');
    expect(request.request.body).toEqual({
      token: 'link-token',
      firstName: 'Anna',
      lastName: 'Neumann',
      password: 'correct horse battery',
    });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await fixture.whenStable();

    expect(text(fixture)).toContain('Your account is ready.');
  });

  it('rejects a password that is too short', async () => {
    const { fixture, http } = render('link-token');

    fill(fixture, 'too short');
    clickButton(fixture, 'Create account');
    await fixture.whenStable();

    http.expectNone('/api/auth/complete-registration');
    expect(text(fixture)).toContain('Use at least 12 characters.');
  });

  it('asks for both names, not blank and not longer than the backend keeps', async () => {
    const { fixture, http } = render('link-token');

    fill(fixture, 'correct horse battery', '   ', 'x'.repeat(101));
    clickButton(fixture, 'Create account');
    await fixture.whenStable();

    http.expectNone('/api/auth/complete-registration');
    expect(text(fixture)).toContain('Enter your first name.');
    expect(text(fixture)).toContain('Use at most 100 characters.');
  });

  it('takes a name of only invisible characters as empty, as the backend does', async () => {
    const { fixture, http } = render('link-token');

    fill(fixture, 'correct horse battery', '\u200B\u2060', 'Neumann');
    clickButton(fixture, 'Create account');
    await fixture.whenStable();

    http.expectNone('/api/auth/complete-registration');
    expect(text(fixture)).toContain('Enter your first name.');
  });

  it('tells assistive technology that both names are required', () => {
    const { fixture } = render('link-token');
    const root = fixture.nativeElement as HTMLElement;

    for (const name of ['given-name', 'family-name']) {
      expect(root.querySelector(`input[autocomplete="${name}"]`)?.hasAttribute('required')).toBe(
        true,
      );
    }
  });

  it('counts characters, not code units, so a name with emoji or rare letters fits', async () => {
    const { fixture, http } = render('link-token');

    // 100 characters, 200 UTF-16 code units: the backend counts code points as well.
    fill(fixture, 'correct horse battery', 'Anna', '𝔄'.repeat(100));
    clickButton(fixture, 'Create account');

    http.expectOne('/api/auth/complete-registration');
  });

  it('refuses control characters in a name', async () => {
    const { fixture, http } = render('link-token');

    fill(fixture, 'correct horse battery', 'Anna\u0007', 'Neumann');
    clickButton(fixture, 'Create account');
    await fixture.whenStable();

    http.expectNone('/api/auth/complete-registration');
    expect(text(fixture)).toContain('Use only letters, spaces and punctuation.');
  });

  it('explains that the link no longer works when the token is rejected', async () => {
    const { fixture, http } = render('used-token');

    fill(fixture, 'correct horse battery');
    clickButton(fixture, 'Create account');
    http
      .expectOne('/api/auth/complete-registration')
      .flush(null, { status: 400, statusText: 'Bad Request' });
    await fixture.whenStable();

    expect(text(fixture)).toContain('This link no longer works');
  });

  it('explains that the link no longer works when it has no token', () => {
    const { fixture } = render(undefined);

    expect(text(fixture)).toContain('This link no longer works');
  });
});
