import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ForgotPassword } from './forgot-password';
import { authPageProviders, clickButton, text, type } from './testing';

describe('ForgotPassword', () => {
  function render() {
    TestBed.configureTestingModule({ providers: authPageProviders });
    const fixture = TestBed.createComponent(ForgotPassword);
    fixture.detectChanges();
    return { fixture, http: TestBed.inject(HttpTestingController) };
  }

  it('requests a reset link without revealing whether the account exists', async () => {
    const { fixture, http } = render();

    type(fixture, 'input', 'anna@example.com');
    clickButton(fixture, 'Send link');
    const request = http.expectOne('/api/auth/request-password-reset');
    expect(request.request.body).toEqual({ email: 'anna@example.com' });
    request.flush(null, { status: 202, statusText: 'Accepted' });
    await fixture.whenStable();

    expect(text(fixture)).toContain('If anna@example.com has an account, we have sent a link');
  });

  it('says when the link cannot be requested, and keeps the form to try again', async () => {
    const { fixture, http } = render();

    type(fixture, 'input', 'anna@example.com');
    clickButton(fixture, 'Send link');
    http.expectOne('/api/auth/request-password-reset').flush(null, {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { 'Retry-After': '60' },
    });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(text(fixture)).toContain('Too many attempts. Please try again in a minute.');
    expect(text(fixture)).toContain('Send link');
  });

  // Only looked up, never stored: the rule for stored addresses (#245) does not apply here.
  it('asks for a link for any address, also one that begins as a formula', async () => {
    const { fixture, http } = render();

    type(fixture, 'input', '-anna@example.com');
    clickButton(fixture, 'Send link');

    http.expectOne('/api/auth/request-password-reset');
  });

  it('does not send an invalid email', async () => {
    const { fixture, http } = render();

    type(fixture, 'input', 'anna@');
    clickButton(fixture, 'Send link');
    await fixture.whenStable();

    http.expectNone('/api/auth/request-password-reset');
    expect(text(fixture)).toContain('Enter a valid email address.');
  });

  it('lets the user correct a mistyped email', async () => {
    const { fixture, http } = render();
    type(fixture, 'input', 'anna@exmaple.com');
    clickButton(fixture, 'Send link');
    http
      .expectOne('/api/auth/request-password-reset')
      .flush(null, { status: 202, statusText: 'Accepted' });
    await fixture.whenStable();

    clickButton(fixture, 'Use a different email');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('input').value).toBe('anna@exmaple.com');
    expect(text(fixture)).toContain('Send link');
  });
});
