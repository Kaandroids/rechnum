import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { authPageProviders, clickButton, text, type, settle, signIn } from '../auth/testing';
import { Session } from '../auth/session';
import { CreateOrganization } from './create-organization';
import { answerSelection, organization } from './testing';

describe('CreateOrganization', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  async function render() {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(CreateOrganization);
    fixture.detectChanges();
    return { fixture, navigate, http: TestBed.inject(HttpTestingController) };
  }

  it('creates the organization and works in it', async () => {
    const { fixture, http, navigate } = await render();

    type(fixture, 'input', '  Muster GmbH ');
    clickButton(fixture, 'Create organization');
    const creation = http.expectOne('/api/organizations');
    creation.flush(organization('org-1', 'Muster GmbH'));
    await settle(fixture);
    answerSelection('org-1');
    await settle(fixture);

    expect(creation.request.body).toEqual({ name: 'Muster GmbH' });
    expect(TestBed.inject(Session).organizationId()).toBe('org-1');
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('asks for a name', async () => {
    const { fixture, http } = await render();

    clickButton(fixture, 'Create organization');
    await settle(fixture);

    http.expectNone('/api/organizations');
    expect(text(fixture)).toContain('Enter the name of the organization.');
  });

  it('asks for a name that is more than spaces', async () => {
    const { fixture, http } = await render();

    type(fixture, 'input', '   ');
    clickButton(fixture, 'Create organization');
    await settle(fixture);

    http.expectNone('/api/organizations');
    expect(text(fixture)).toContain('Enter the name of the organization.');
  });

  it('allows the longest name once it is trimmed', async () => {
    const { fixture, http } = await render();

    type(fixture, 'input', ` ${'a'.repeat(200)} `);
    clickButton(fixture, 'Create organization');

    expect(http.expectOne('/api/organizations').request.body).toEqual({ name: 'a'.repeat(200) });
  });

  it('refuses a name longer than 200 characters without sending it', async () => {
    const { fixture, http } = await render();

    type(fixture, 'input', 'a'.repeat(201));
    clickButton(fixture, 'Create organization');
    await settle(fixture);

    http.expectNone('/api/organizations');
    expect(text(fixture)).toContain('This name is too long.');
  });

  it('does not create a second organization when it tries again', async () => {
    const { fixture, http, navigate } = await render();
    type(fixture, 'input', 'Muster GmbH');
    clickButton(fixture, 'Create organization');
    http.expectOne('/api/organizations').flush(organization('org-1', 'Muster GmbH'));
    await settle(fixture);
    http
      .expectOne('/api/auth/organization')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    expect(text(fixture)).toContain(
      'Your organization has been created, but we could not open it.',
    );
    expect(fixture.nativeElement.querySelector('input').disabled).toBe(true);

    clickButton(fixture, 'Create organization');
    await settle(fixture);
    answerSelection('org-1');
    await settle(fixture);

    http.expectNone('/api/organizations');
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('signs out a user who signed in with the wrong account', async () => {
    const { fixture, navigate } = await render();
    vi.spyOn(TestBed.inject(Session), 'logout').mockResolvedValue();

    clickButton(fixture, 'Sign out');
    await settle(fixture);

    expect(navigate).toHaveBeenCalledWith('/login');
  });
});
