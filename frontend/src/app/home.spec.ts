import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { clickButton, text, authPageProviders } from './auth/testing';
import { Session } from './auth/session';
import { Home } from './home';

describe('Home', () => {
  function render(logout: () => Promise<void>) {
    TestBed.configureTestingModule({ providers: authPageProviders });
    vi.spyOn(TestBed.inject(Session), 'logout').mockImplementation(logout);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    return { fixture, navigate };
  }

  it('signs out and goes to the login', async () => {
    const { fixture, navigate } = render(() => Promise.resolve());

    clickButton(fixture, 'Sign out');
    await fixture.whenStable();

    expect(navigate).toHaveBeenCalledWith('/login');
  });

  it('stays and says so when signing out failed', async () => {
    const { fixture, navigate } = render(() => Promise.reject(new Error('offline')));

    clickButton(fixture, 'Sign out');
    await fixture.whenStable();

    expect(text(fixture)).toContain('We could not sign you out.');
    expect(navigate).not.toHaveBeenCalled();
  });
});
