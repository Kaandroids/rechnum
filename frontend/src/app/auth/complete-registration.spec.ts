import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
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

  it('creates the account with the token from the link', async () => {
    const { fixture, http } = render('link-token');

    type(fixture, 'input', 'correct horse battery');
    clickButton(fixture, 'Create account');
    const request = http.expectOne('/api/auth/complete-registration');
    expect(request.request.body).toEqual({
      token: 'link-token',
      password: 'correct horse battery',
    });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await fixture.whenStable();

    expect(text(fixture)).toContain('Your account is ready.');
  });

  it('rejects a password that is too short', async () => {
    const { fixture, http } = render('link-token');

    type(fixture, 'input', 'too short');
    clickButton(fixture, 'Create account');
    await fixture.whenStable();

    http.expectNone('/api/auth/complete-registration');
    expect(text(fixture)).toContain('Use at least 12 characters.');
  });

  it('explains that the link no longer works when the token is rejected', async () => {
    const { fixture, http } = render('used-token');

    type(fixture, 'input', 'correct horse battery');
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
