import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { authPageProviders } from '../auth/testing';
import { Session } from '../auth/session';
import { Organizations } from './organizations';
import { answerSelection, organization, signIn } from './testing';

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
});
