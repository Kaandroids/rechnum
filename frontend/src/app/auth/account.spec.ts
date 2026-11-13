import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Account } from './account';
import { Session } from './session';
import { authPageProviders, signIn } from './testing';

describe('Account', () => {
  it('forgets the account when the session ends', async () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const account = TestBed.inject(Account);
    const http = TestBed.inject(HttpTestingController);
    const load = account.load();
    http.expectOne('/api/account').flush({ email: 'anna@muster-gmbh.de' });
    await load;
    expect(account.current()?.email).toBe('anna@muster-gmbh.de');

    const logout = TestBed.inject(Session).logout();
    http.expectOne('/api/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
    await logout;
    TestBed.tick();

    expect(account.current()).toBeNull();
  });
});
