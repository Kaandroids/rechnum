import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Session } from './session';
import { accessToken, authPageProviders, signIn } from './testing';

describe('Session', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  function setUp() {
    TestBed.configureTestingModule({ providers: authPageProviders });
    return { session: TestBed.inject(Session), http: TestBed.inject(HttpTestingController) };
  }

  it('keeps the access token from the login', async () => {
    const { session, http } = setUp();

    const login = session.login('anna@example.com', 'correct horse battery');
    http
      .expectOne('/api/auth/login')
      .flush({ accessToken: 'access-1', expiresIn: 900, status: 'AUTHENTICATED' });
    await login;

    expect(session.authenticated()).toBe(true);
    expect(session.accessToken()).toBe('access-1');
  });

  it("reads the user's id from the access token, and none from a token without one", async () => {
    const { session, http } = setUp();
    await signIn('user-42');

    expect(session.userId()).toBe('user-42');

    const refresh = session.refresh();
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush({ accessToken: 'not-a-jwt', expiresIn: 900 });
    await refresh;
    expect(session.userId()).toBeNull();
  });

  it('does not start a session for a login that needs another step', async () => {
    const { session, http } = setUp();

    const login = session.login('anna@example.com', 'correct horse battery');
    http.expectOne('/api/auth/login').flush({ status: 'MFA_REQUIRED' });

    await expect(login).rejects.toThrow();
    expect(session.authenticated()).toBe(false);
  });

  it('ends the session of this browser on the server after a password reset', async () => {
    const { session, http } = setUp();
    const login = session.login('anna@example.com', 'correct horse battery');
    http
      .expectOne('/api/auth/login')
      .flush({ accessToken: 'access-1', expiresIn: 900, status: 'AUTHENTICATED' });
    await login;

    const end = session.endAfterPasswordReset();
    http.expectOne('/api/auth/logout').flush(null, { status: 401, statusText: 'Unauthorized' });
    await end;

    expect(session.authenticated()).toBe(false);
  });

  it('skips the refresh on start when this browser had no session', async () => {
    const { session, http } = setUp();

    await session.restore();

    http.expectNone('/api/auth/refresh');
  });

  it('restores the session on start when this browser had one', async () => {
    localStorage.setItem('rechnum.had-session', '1');
    const { session, http } = setUp();

    const restore = session.restore();
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush({ accessToken: 'access-1', expiresIn: 900 });
    await restore;

    expect(session.authenticated()).toBe(true);
  });

  it('restores the session in the organization this tab worked in', async () => {
    localStorage.setItem('rechnum.had-session', '1');
    sessionStorage.setItem(
      'rechnum.organization',
      JSON.stringify({ user: 'user-1', organizationId: 'org-1' }),
    );
    const { session, http } = setUp();

    const restore = session.restore();
    await Promise.resolve();
    const request = http.expectOne('/api/auth/refresh');
    request.flush({ accessToken: 'access-1', expiresIn: 900 });
    await restore;

    expect(request.request.body).toEqual({ organizationId: 'org-1' });
    expect(session.organizationId()).toBe('org-1');
    expect(session.organizationLost()).toBe(false);
  });

  it('shares one refresh request between concurrent callers', async () => {
    const { session, http } = setUp();

    const first = session.refresh();
    const second = session.refresh();
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush({ accessToken: 'access-2', expiresIn: 900 });

    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(session.accessToken()).toBe('access-2');
  });

  it('ends the session and leaves the page when the refresh is rejected', async () => {
    const { session, http } = setUp();
    const refresh = session.refresh();
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush({ accessToken: 'access-1', expiresIn: 900 });
    await refresh;

    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const rejected = session.refresh();
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush(null, { status: 401, statusText: 'Unauthorized' });

    expect(await rejected).toBe(false);
    expect(session.authenticated()).toBe(false);
    expect(navigate).toHaveBeenCalledWith(['/login'], expect.anything());
  });

  it('keeps the session and tries again when the refresh fails for a passing reason', async () => {
    vi.useFakeTimers();
    try {
      const { session, http } = setUp();
      const login = session.login('anna@example.com', 'correct horse battery');
      http
        .expectOne('/api/auth/login')
        .flush({ accessToken: 'access-1', expiresIn: 900, status: 'AUTHENTICATED' });
      await login;

      const refresh = session.refresh();
      await vi.advanceTimersByTimeAsync(0);
      http.expectOne('/api/auth/refresh').flush(null, { status: 503, statusText: 'Unavailable' });

      expect(await refresh).toBe(false);
      expect(session.accessToken()).toBe('access-1');
      await vi.advanceTimersByTimeAsync(15_000);
      http.expectOne('/api/auth/refresh');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not come back from a refresh that is answered after the logout', async () => {
    const { session, http } = setUp();
    const login = session.login('anna@example.com', 'correct horse battery');
    http
      .expectOne('/api/auth/login')
      .flush({ accessToken: 'access-1', expiresIn: 900, status: 'AUTHENTICATED' });
    await login;

    const refresh = session.refresh();
    await Promise.resolve();
    const logout = session.logout();
    http.expectOne('/api/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
    await logout;
    http.expectOne('/api/auth/refresh').flush({ accessToken: 'access-2', expiresIn: 900 });

    expect(await refresh).toBe(false);
    expect(session.authenticated()).toBe(false);
  });

  it('refreshes before the access token expires', async () => {
    vi.useFakeTimers();
    try {
      const { session, http } = setUp();
      const login = session.login('anna@example.com', 'correct horse battery');
      http
        .expectOne('/api/auth/login')
        .flush({ accessToken: 'access-1', expiresIn: 900, status: 'AUTHENTICATED' });
      await login;

      await vi.advanceTimersByTimeAsync(839_000);
      http.expectNone('/api/auth/refresh');
      await vi.advanceTimersByTimeAsync(1_000);
      http.expectOne('/api/auth/refresh');
    } finally {
      vi.useRealTimers();
    }
  });

  async function select(session: Session, http: HttpTestingController, organizationId: string) {
    const selection = session.selectOrganization(organizationId);
    http
      .expectOne('/api/auth/organization')
      .flush({ accessToken: `access-${organizationId}`, expiresIn: 900 });
    await selection;
  }

  it('works in the selected organization', async () => {
    const { session, http } = setUp();
    await signIn();

    await select(session, http, 'org-1');

    expect(session.organizationId()).toBe('org-1');
    expect(session.accessToken()).toBe('access-org-1');
    // For this tab only, so a reload keeps it; with who selected it.
    expect(JSON.parse(sessionStorage.getItem('rechnum.organization')!)).toEqual({
      user: 'user-1',
      organizationId: 'org-1',
    });
  });

  it('keeps the selected organization when it refreshes', async () => {
    const { session, http } = setUp();
    await signIn();
    await select(session, http, 'org-1');

    const refresh = session.refresh();
    await Promise.resolve();
    const request = http.expectOne('/api/auth/refresh');
    request.flush({ accessToken: 'access-2', expiresIn: 900 });
    await refresh;

    expect(request.request.body).toEqual({ organizationId: 'org-1' });
    expect(session.organizationId()).toBe('org-1');
  });

  it('keeps the session without the organization when the user was removed from it', async () => {
    const { session, http } = setUp();
    await signIn();
    await select(session, http, 'org-1');

    const refresh = session.refresh();
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush(null, { status: 403, statusText: 'Forbidden' });
    await Promise.resolve();
    await Promise.resolve();
    const retry = http.expectOne('/api/auth/refresh');
    retry.flush({ accessToken: accessToken('user-1'), expiresIn: 900 });

    expect(await refresh).toBe(true);
    expect(retry.request.body).toEqual({ organizationId: null });
    expect(session.organizationId()).toBeNull();
    expect(session.accessToken()).toBe(accessToken('user-1'));
    expect(session.organizationLost()).toBe(true);
    expect(sessionStorage.getItem('rechnum.organization')).toBeNull();

    // Until the user has seen it: the replacement selection is what it tells them about.
    await select(session, http, 'org-2');
    expect(session.organizationLost()).toBe(true);
    session.acknowledgeOrganizationLost();
    expect(session.organizationLost()).toBe(false);
  });

  it('does not report a lost organization to another account that signed in since', async () => {
    // The tab worked in org-1 for user-1; user-2 signed in in another tab, so the cookie is theirs.
    localStorage.setItem('rechnum.had-session', '1');
    sessionStorage.setItem(
      'rechnum.organization',
      JSON.stringify({ user: 'user-1', organizationId: 'org-1' }),
    );
    const { session, http } = setUp();

    const restore = session.restore();
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush(null, { status: 403, statusText: 'Forbidden' });
    await Promise.resolve();
    await Promise.resolve();
    http
      .expectOne('/api/auth/refresh')
      .flush({ accessToken: accessToken('user-2'), expiresIn: 900 });
    await restore;

    expect(session.organizationId()).toBeNull();
    expect(session.organizationLost()).toBe(false);
  });

  it('signs in without the organization the tab remembers', async () => {
    sessionStorage.setItem(
      'rechnum.organization',
      JSON.stringify({ user: 'user-1', organizationId: 'org-1' }),
    );
    const { session } = setUp();

    await signIn('user-2');

    expect(session.organizationId()).toBeNull();
    expect(sessionStorage.getItem('rechnum.organization')).toBeNull();
  });

  it('keeps the token of an organization selected while a refresh was under way', async () => {
    const { session, http } = setUp();
    await signIn();

    const refresh = session.refresh();
    await Promise.resolve();
    await select(session, http, 'org-1');
    http.expectOne('/api/auth/refresh').flush({ accessToken: 'access-2', expiresIn: 900 });
    await refresh;

    expect(session.organizationId()).toBe('org-1');
    expect(session.accessToken()).toBe('access-org-1');
  });

  it('ends the session when it was over although an organization was selected meanwhile', async () => {
    const { session, http } = setUp();
    await signIn();

    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    const refresh = session.refresh();
    await Promise.resolve();
    await select(session, http, 'org-1');
    http.expectOne('/api/auth/refresh').flush(null, { status: 401, statusText: 'Unauthorized' });

    expect(await refresh).toBe(false);
    expect(session.authenticated()).toBe(false);
    expect(navigate).toHaveBeenCalledWith(['/login'], expect.anything());
  });

  it('does not come back from a selection that is answered after the logout', async () => {
    const { session, http } = setUp();
    await signIn();

    const selection = session.selectOrganization('org-1');
    const logout = session.logout();
    http.expectOne('/api/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
    await logout;
    http.expectOne('/api/auth/organization').flush({ accessToken: 'access-org-1', expiresIn: 900 });
    await selection;

    expect(session.authenticated()).toBe(false);
    expect(session.organizationId()).toBeNull();
  });

  it('forgets the organization when the session ends', async () => {
    const { session, http } = setUp();
    await signIn();
    await select(session, http, 'org-1');

    session.end();

    expect(session.organizationId()).toBeNull();
    expect(sessionStorage.getItem('rechnum.organization')).toBeNull();
  });

  it('keeps the session when the server could not end it', async () => {
    const { session, http } = setUp();
    const login = session.login('anna@example.com', 'correct horse battery');
    http
      .expectOne('/api/auth/login')
      .flush({ accessToken: 'access-1', expiresIn: 900, status: 'AUTHENTICATED' });
    await login;

    const logout = session.logout();
    http.expectOne('/api/auth/logout').flush(null, { status: 503, statusText: 'Unavailable' });

    await expect(logout).rejects.toBeDefined();
    expect(session.authenticated()).toBe(true);
  });
});
