import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { authPageProviders, clickButton, text, settle, signIn } from '../auth/testing';
import { Session } from '../auth/session';
import { answerSelection, organization } from '../organization/testing';
import { Shell } from './shell';

describe('Shell', () => {
  beforeEach(() => localStorage.clear());

  async function render() {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(Shell);
    fixture.detectChanges();
    return { fixture, navigate, http: TestBed.inject(HttpTestingController) };
  }

  it('works in the first organization of the user', async () => {
    const { fixture, http } = await render();

    http
      .expectOne('/api/organizations')
      .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);
    await settle(fixture);
    answerSelection('org-1');
    await settle(fixture);

    expect(TestBed.inject(Session).organizationId()).toBe('org-1');
    expect(text(fixture)).toContain('Muster GmbH');
  });

  it('sends a user without an organization to create one', async () => {
    const { fixture, http, navigate } = await render();

    http.expectOne('/api/organizations').flush([]);
    await settle(fixture);

    expect(navigate).toHaveBeenCalledWith('/organizations/new');
  });

  it('stays where the user went while the organizations were loading', async () => {
    const { fixture, http, navigate } = await render();

    fixture.destroy();
    http.expectOne('/api/organizations').flush([]);
    await settle();

    expect(navigate).not.toHaveBeenCalled();
  });

  it('offers to try again when the organizations could not be loaded', async () => {
    const { fixture, http } = await render();
    http.expectOne('/api/organizations').flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    expect(text(fixture)).toContain('We could not load your organizations.');

    clickButton(fixture, 'Try again');
    http.expectOne('/api/organizations').flush([organization('org-1', 'Muster GmbH')]);
    await settle(fixture);
    answerSelection('org-1');
    await settle(fixture);

    expect(text(fixture)).not.toContain('We could not load your organizations.');
    expect(text(fixture)).toContain('Muster GmbH');
  });

  it('works in another organization when the user was removed from the selected one', async () => {
    const { fixture, http } = await render();
    http
      .expectOne('/api/organizations')
      .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);
    await settle(fixture);
    answerSelection('org-1');
    await settle(fixture);

    const refresh = TestBed.inject(Session).refresh();
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush(null, { status: 403, statusText: 'Forbidden' });
    await Promise.resolve();
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush({ accessToken: 'access-2', expiresIn: 900 });
    await refresh;
    fixture.detectChanges();
    http.expectOne('/api/organizations').flush([organization('org-2', 'Zeta AG')]);
    await settle(fixture);
    answerSelection('org-2');
    await settle(fixture);

    expect(text(fixture)).toContain('Zeta AG');
  });

  it('signs out and goes to the login', async () => {
    const { fixture, navigate } = await render();
    vi.spyOn(TestBed.inject(Session), 'logout').mockResolvedValue();

    clickButton(fixture, 'Sign out');
    await settle(fixture);

    expect(navigate).toHaveBeenCalledWith('/login');
  });

  it('stays and says so when signing out failed', async () => {
    const { fixture, navigate } = await render();
    vi.spyOn(TestBed.inject(Session), 'logout').mockRejectedValue(new Error('offline'));

    clickButton(fixture, 'Sign out');
    await settle(fixture);

    expect(text(fixture)).toContain('We could not sign you out.');
    expect(navigate).not.toHaveBeenCalled();
  });
});
