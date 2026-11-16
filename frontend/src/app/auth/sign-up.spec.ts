import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SignUp } from './sign-up';
import { authPageProviders, clickButton, text, type } from './testing';

describe('SignUp', () => {
  function render() {
    TestBed.configureTestingModule({ providers: authPageProviders });
    const fixture = TestBed.createComponent(SignUp);
    fixture.detectChanges();
    return { fixture, http: TestBed.inject(HttpTestingController) };
  }

  it('sends the registration link and asks to check the inbox', async () => {
    const { fixture, http } = render();

    type(fixture, 'input', 'anna@example.com');
    clickButton(fixture, 'Continue');
    const request = http.expectOne('/api/auth/register');
    expect(request.request.body).toEqual({ email: 'anna@example.com' });
    request.flush(null, { status: 202, statusText: 'Accepted' });
    await fixture.whenStable();

    expect(text(fixture)).toContain('Check your inbox');
    expect(text(fixture)).toContain('anna@example.com');
  });

  it('sends the link again', async () => {
    const { fixture, http } = render();
    type(fixture, 'input', 'anna@example.com');
    clickButton(fixture, 'Continue');
    http.expectOne('/api/auth/register').flush(null, { status: 202, statusText: 'Accepted' });
    await fixture.whenStable();

    clickButton(fixture, 'Send again');
    http.expectOne('/api/auth/register').flush(null, { status: 202, statusText: 'Accepted' });
    await fixture.whenStable();

    expect(text(fixture)).toContain('We have sent you a new link.');
  });

  it('does not send an invalid email', async () => {
    const { fixture, http } = render();

    type(fixture, 'input', 'anna@');
    clickButton(fixture, 'Continue');
    await fixture.whenStable();

    http.expectNone('/api/auth/register');
    expect(text(fixture)).toContain('Enter a valid email address.');
  });

  // Kept as it is in the audit log export, where a spreadsheet would run it (#245).
  it('does not send an address that begins as a formula', async () => {
    const { fixture, http } = render();

    type(fixture, 'input', '-anna@example.com');
    clickButton(fixture, 'Continue');
    await fixture.whenStable();

    http.expectNone('/api/auth/register');
    expect(text(fixture)).toContain(
      'Must not begin with an equals sign (=), plus (+), minus (-) or at sign (@), also after spaces.',
    );
  });

  it('says when to try again after too many attempts', async () => {
    const { fixture, http } = render();

    type(fixture, 'input', 'anna@example.com');
    clickButton(fixture, 'Continue');
    http.expectOne('/api/auth/register').flush(null, {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { 'Retry-After': '120' },
    });
    await fixture.whenStable();

    expect(text(fixture)).toContain('Please try again in 2 minutes.');
    expect(text(fixture)).not.toContain('Check your inbox');
  });
});
