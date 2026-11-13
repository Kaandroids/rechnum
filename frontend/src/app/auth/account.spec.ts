import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Account } from './account';
import { Session } from './session';
import { authPageProviders, signIn } from './testing';

describe('Account', () => {
  function signOut() {
    const logout = TestBed.inject(Session).logout();
    TestBed.inject(HttpTestingController)
      .expectOne('/api/auth/logout')
      .flush(null, { status: 204, statusText: 'No Content' });
    return logout;
  }

  it('loads the account when the session starts and forgets it when it ends', async () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const account = TestBed.inject(Account);
    TestBed.tick();
    TestBed.inject(HttpTestingController)
      .expectOne('/api/account')
      .flush({ email: 'anna@muster-gmbh.de' });
    await Promise.resolve();
    expect(account.current()?.email).toBe('anna@muster-gmbh.de');

    await signOut();
    TestBed.tick();

    expect(account.current()).toBeNull();
  });

  it('drops an answer that arrives after the sign-out', async () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const account = TestBed.inject(Account);
    TestBed.tick();
    const late = TestBed.inject(HttpTestingController).expectOne('/api/account');

    await signOut();
    TestBed.tick();
    late.flush({ email: 'anna@muster-gmbh.de' });
    await Promise.resolve();

    expect(account.current()).toBeNull();
  });
});
