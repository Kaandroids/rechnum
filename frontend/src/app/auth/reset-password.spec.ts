import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ResetPassword } from './reset-password';
import { Session } from './session';
import { authPageProviders, clickButton, text, type } from './testing';

describe('ResetPassword', () => {
  function render(token?: string) {
    TestBed.configureTestingModule({ providers: authPageProviders });
    const end = vi.spyOn(TestBed.inject(Session), 'endForAnotherAccount').mockResolvedValue();
    const fixture = TestBed.createComponent(ResetPassword);
    fixture.componentRef.setInput('token', token);
    fixture.detectChanges();
    return { fixture, http: TestBed.inject(HttpTestingController), end };
  }

  it('sets the new password and forgets the session the reset ended', async () => {
    const { fixture, http, end } = render('reset-token');

    type(fixture, 'input', 'correct horse battery');
    clickButton(fixture, 'Save password');
    const request = http.expectOne('/api/auth/reset-password');
    expect(request.request.body).toEqual({
      token: 'reset-token',
      password: 'correct horse battery',
    });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await fixture.whenStable();

    expect(text(fixture)).toContain('Your password is changed.');
    expect(end).toHaveBeenCalled();
  });

  it('explains that the link no longer works when the token is rejected', async () => {
    const { fixture, http } = render('used-token');

    type(fixture, 'input', 'correct horse battery');
    clickButton(fixture, 'Save password');
    http
      .expectOne('/api/auth/reset-password')
      .flush(null, { status: 400, statusText: 'Bad Request' });
    await fixture.whenStable();

    expect(text(fixture)).toContain('This link no longer works');
  });

  it('says when the password cannot be saved, and keeps the form to try again', async () => {
    const { fixture, http, end } = render('reset-token');

    type(fixture, 'input', 'correct horse battery');
    clickButton(fixture, 'Save password');
    http
      .expectOne('/api/auth/reset-password')
      .flush(null, { status: 503, statusText: 'Service Unavailable' });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(text(fixture)).toContain('Something went wrong on our side.');
    expect(text(fixture)).not.toContain('This link no longer works');
    expect(end).not.toHaveBeenCalled();
  });

  it('rejects a password that is too short', async () => {
    const { fixture, http } = render('reset-token');

    type(fixture, 'input', 'too short');
    clickButton(fixture, 'Save password');
    await fixture.whenStable();

    http.expectNone('/api/auth/reset-password');
    expect(text(fixture)).toContain('Use at least 12 characters.');
  });
});
