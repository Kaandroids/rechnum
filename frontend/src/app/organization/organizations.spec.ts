import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { authPageProviders, signIn } from '../auth/testing';
import { Session } from '../auth/session';
import { Organizations } from './organizations';
import { answerSelection, organization } from './testing';

describe('Organizations', () => {
  beforeEach(() => localStorage.clear());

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
    const created = organizations.create('Muster GmbH');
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

    const created = organizations.create('Zeta AG');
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
});
