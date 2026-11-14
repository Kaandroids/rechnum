import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Login } from './login';
import { authPageProviders, clickButton, text, type } from './testing';

describe('Login', () => {
  function render(returnUrl?: string) {
    TestBed.configureTestingModule({ providers: authPageProviders });
    const fixture = TestBed.createComponent(Login);
    fixture.componentRef.setInput('returnUrl', returnUrl);
    fixture.detectChanges();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    return { fixture, http: TestBed.inject(HttpTestingController), navigate };
  }

  async function signIn(fixture: ReturnType<typeof render>['fixture']) {
    type(fixture, 'input[type=email]', 'anna@example.com');
    type(fixture, 'input[type=password]', 'correct horse battery');
    clickButton(fixture, 'Sign in');
  }

  it('signs in and goes where the user wanted to go', async () => {
    const { fixture, http, navigate } = render('/invoices');

    await signIn(fixture);
    http
      .expectOne('/api/auth/login')
      .flush({ accessToken: 'access-1', expiresIn: 900, status: 'AUTHENTICATED' });
    await fixture.whenStable();

    expect(navigate).toHaveBeenCalledWith('/invoices');
  });

  it('comes back to an invitation with its link intact after signing in', async () => {
    const { fixture, http, navigate } = render('/invitations?token=abc');

    await signIn(fixture);
    http
      .expectOne('/api/auth/login')
      .flush({ accessToken: 'access-1', expiresIn: 900, status: 'AUTHENTICATED' });
    await fixture.whenStable();

    expect(navigate).toHaveBeenCalledWith('/invitations?token=abc');
  });

  it('does not redirect to other sites after signing in', async () => {
    const { fixture, http, navigate } = render('//evil.example');

    await signIn(fixture);
    http
      .expectOne('/api/auth/login')
      .flush({ accessToken: 'access-1', expiresIn: 900, status: 'AUTHENTICATED' });
    await fixture.whenStable();

    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('says when email or password is wrong', async () => {
    const { fixture, http, navigate } = render();

    await signIn(fixture);
    http.expectOne('/api/auth/login').flush(null, { status: 401, statusText: 'Unauthorized' });
    await fixture.whenStable();

    expect(text(fixture)).toContain('Email or password is wrong.');
    expect(navigate).not.toHaveBeenCalled();
  });
});
