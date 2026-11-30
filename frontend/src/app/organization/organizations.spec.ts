import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { accessToken, authPageProviders, signIn } from '../auth/testing';
import { Session } from '../auth/session';
import { Organizations } from './organizations';
import { answerSelection, organization } from './testing';

describe('Organizations', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('keeps the selected organization while the user is a member there', async () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const http = TestBed.inject(HttpTestingController);
    const selection = TestBed.inject(Session).selectOrganization('org-2');
    answerSelection('org-2');
    await selection;
    const organizations = TestBed.inject(Organizations);

    const selected = organizations.selectAny();
    http
      .expectOne('/api/organizations')
      .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);

    expect(await selected).toBe(true);
    http.expectNone('/api/auth/organization');
    expect(organizations.current()?.name).toBe('Zeta AG');
  });

  it('forgets the organizations of an account when its session ends', async () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const organizations = TestBed.inject(Organizations);
    const created = organizations.create({ name: 'Muster GmbH' });
    TestBed.inject(HttpTestingController)
      .expectOne('/api/organizations')
      .flush(organization('org-1', 'Muster GmbH'));
    await created;

    TestBed.inject(Session).end();
    TestBed.tick();
    await signIn();
    const selection = TestBed.inject(Session).selectOrganization('org-1');
    answerSelection('org-1');
    await selection;

    expect(organizations.current()).toBeNull();
  });

  it('counts the list as loaded only once it came from the server', async () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const http = TestBed.inject(HttpTestingController);
    const organizations = TestBed.inject(Organizations);

    const created = organizations.create({ name: 'Zeta AG' });
    http.expectOne('/api/organizations').flush(organization('org-2', 'Zeta AG'));
    await created;
    expect(organizations.loaded()).toBe(false);

    const selected = organizations.selectAny();
    http
      .expectOne('/api/organizations')
      .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);
    await Promise.resolve();
    answerSelection('org-1');
    await selected;
    expect(organizations.loaded()).toBe(true);
    expect(organizations.all().map((o) => o.name)).toEqual(['Muster GmbH', 'Zeta AG']);

    TestBed.inject(Session).end();
    TestBed.tick();
    expect(organizations.loaded()).toBe(false);
  });

  async function workIn(userId: string, ...organizationIds: string[]) {
    const http = TestBed.inject(HttpTestingController);
    const organizations = TestBed.inject(Organizations);
    const selected = organizations.selectAny();
    http
      .expectOne('/api/organizations')
      .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);
    await Promise.resolve();
    answerSelection('org-1', userId);
    await selected;
    TestBed.tick();
    for (const id of organizationIds) {
      const switched = organizations.select(organization(id, id));
      answerSelection(id, userId);
      await switched;
      TestBed.tick();
    }
    return organizations;
  }

  it('remembers the organizations worked in, last first, as far as the user is a member', async () => {
    localStorage.setItem(
      'rechnum.recent-organizations',
      JSON.stringify({ user: 'user-1', ids: ['org-gone', 'org-1', 'o3', 'o4', 'o5'] }),
    );
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn('user-1');

    const organizations = await workIn('user-1', 'org-2');

    expect(organizations.recent().map((o) => o.id)).toEqual(['org-2', 'org-1']);
    // Three at most; a reload starts from what is stored.
    expect(JSON.parse(localStorage.getItem('rechnum.recent-organizations')!)).toEqual({
      user: 'user-1',
      ids: ['org-2', 'org-1', 'org-gone'],
    });
  });

  it("does not show another account's recent organizations, and replaces them", async () => {
    localStorage.setItem(
      'rechnum.recent-organizations',
      JSON.stringify({ user: 'user-1', ids: ['org-2'] }),
    );
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn('user-2');

    const organizations = await workIn('user-2');

    expect(organizations.recent().map((o) => o.id)).toEqual(['org-1']);
    expect(JSON.parse(localStorage.getItem('rechnum.recent-organizations')!)).toEqual({
      user: 'user-2',
      ids: ['org-1'],
    });
  });

  it('keeps what another tab opened meanwhile', async () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn('user-1');
    const organizations = await workIn('user-1');
    localStorage.setItem(
      'rechnum.recent-organizations',
      JSON.stringify({ user: 'user-1', ids: ['org-other-tab', 'org-1'] }),
    );

    const switched = organizations.select(organization('org-2', 'Zeta AG'));
    answerSelection('org-2', 'user-1');
    await switched;
    TestBed.tick();

    expect(JSON.parse(localStorage.getItem('rechnum.recent-organizations')!).ids).toEqual([
      'org-2',
      'org-other-tab',
      'org-1',
    ]);
  });

  it('starts with no recent organizations when storage holds something else', async () => {
    localStorage.setItem('rechnum.recent-organizations', '{"not": "a list"}');
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();

    expect(TestBed.inject(Organizations).recent()).toEqual([]);
  });

  it('starts a new tab in the organization the user worked in last', async () => {
    localStorage.setItem(
      'rechnum.recent-organizations',
      JSON.stringify({ user: 'user-1', ids: ['org-2'] }),
    );
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn('user-1');
    const organizations = TestBed.inject(Organizations);
    TestBed.tick();
    const http = TestBed.inject(HttpTestingController);

    const selected = organizations.selectAny();
    http
      .expectOne('/api/organizations')
      .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);
    await Promise.resolve();
    answerSelection('org-2');

    expect(await selected).toBe(true);
    expect(TestBed.inject(Session).organizationId()).toBe('org-2');
  });

  it('starts where the user worked last in any tab', async () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn('user-1');
    const organizations = TestBed.inject(Organizations);
    TestBed.tick();
    // Another tab switched to org-2 after this one read the list.
    localStorage.setItem(
      'rechnum.recent-organizations',
      JSON.stringify({ user: 'user-1', ids: ['org-2'] }),
    );
    const http = TestBed.inject(HttpTestingController);

    const selected = organizations.selectAny();
    http
      .expectOne('/api/organizations')
      .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);
    await Promise.resolve();
    answerSelection('org-2');
    await selected;

    expect(TestBed.inject(Session).organizationId()).toBe('org-2');
  });

  it('does not count a reload of an old tab as working there', async () => {
    localStorage.setItem('rechnum.had-session', '1');
    localStorage.setItem(
      'rechnum.recent-organizations',
      JSON.stringify({ user: 'user-1', ids: ['org-2', 'org-1'] }),
    );
    sessionStorage.setItem(
      'rechnum.organization',
      JSON.stringify({ user: 'user-1', organizationId: 'org-1' }),
    );
    TestBed.configureTestingModule({ providers: authPageProviders });
    const http = TestBed.inject(HttpTestingController);
    const organizations = TestBed.inject(Organizations);
    const restore = TestBed.inject(Session).restore();
    await Promise.resolve();
    http
      .expectOne('/api/auth/refresh')
      .flush({ accessToken: accessToken('user-1', 'org-1'), expiresIn: 900 });
    await restore;
    TestBed.tick();

    const selected = organizations.selectAny();
    http
      .expectOne('/api/organizations')
      .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);
    await selected;
    TestBed.tick();

    expect(organizations.current()?.id).toBe('org-1');
    expect(JSON.parse(localStorage.getItem('rechnum.recent-organizations')!).ids).toEqual([
      'org-2',
      'org-1',
    ]);
  });

  it('leaves the organization and drops it from the token and the list', async () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const http = TestBed.inject(HttpTestingController);
    const session = TestBed.inject(Session);
    const organizations = TestBed.inject(Organizations);
    const listed = organizations.selectAny();
    http
      .expectOne('/api/organizations')
      .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);
    await Promise.resolve();
    answerSelection('org-1');
    await listed;

    const left = organizations.leaveCurrent();
    http
      .expectOne({ method: 'POST', url: '/api/organizations/current/leave' })
      .flush(null, { status: 204, statusText: 'No Content' });
    await new Promise((resolve) => setTimeout(resolve));
    // A token that acts in no organization; picking the next is the shell's.
    const refresh = http.expectOne('/api/auth/refresh');
    expect(refresh.request.body).toEqual({ organizationId: null });
    refresh.flush({ accessToken: accessToken('user-1'), expiresIn: 900 });
    await left;

    expect(session.organizationId()).toBeNull();
    expect(organizations.current()).toBeNull();
    expect(organizations.all().map(({ id }) => id)).toEqual(['org-2']);
    expect(session.organizationLost()).toBe(false);
    http.expectNone('/api/organizations');
  });

  it('waits for a refresh still running for the left organization', async () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const http = TestBed.inject(HttpTestingController);
    const session = TestBed.inject(Session);
    const selection = session.selectOrganization('org-1');
    answerSelection('org-1');
    await selection;
    void session.refresh();
    const running = http.expectOne('/api/auth/refresh');
    expect(running.request.body).toEqual({ organizationId: 'org-1' });

    const left = session.leaveOrganization();
    // Answered as a refusal: the user is no longer a member there.
    running.flush(null, { status: 403, statusText: 'Forbidden' });
    // The refusal is followed by a refresh without it, then by the one leaving asks for.
    let done = false;
    void left.then(() => (done = true));
    for (let round = 0; round < 5 && !done; round++) {
      await new Promise((resolve) => setTimeout(resolve));
      http
        .match('/api/auth/refresh')
        .forEach((request) =>
          request.flush({ accessToken: accessToken('user-1'), expiresIn: 900 }),
        );
    }
    await left;

    expect(session.organizationId()).toBeNull();
    expect(session.organizationLost()).toBe(false);
  });

  it('asks for its own token without the organization after a running refresh for it', async () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const http = TestBed.inject(HttpTestingController);
    const session = TestBed.inject(Session);
    const selection = session.selectOrganization('org-1');
    answerSelection('org-1');
    await selection;
    void session.refresh();
    const running = http.expectOne('/api/auth/refresh');

    const left = session.leaveOrganization();
    // Answered before the backend saw the leave: a token still acting in the organization.
    running.flush({ accessToken: accessToken('user-1', 'org-1'), expiresIn: 900 });
    await new Promise((resolve) => setTimeout(resolve));
    const own = http.expectOne('/api/auth/refresh');
    expect(own.request.body).toEqual({ organizationId: null });
    own.flush({ accessToken: accessToken('user-1'), expiresIn: 900 });
    await left;

    expect(session.accessToken()).toBe(accessToken('user-1'));
  });
});
