import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { provideApi } from '../api';
import { accessTokenInterceptor } from './access-token.interceptor';
import { Session } from './session';
import { SKIP_REFRESH } from './skip-refresh';
import { answerSelection } from '../organization/testing';
import { accessToken, settle } from './testing';

describe('accessTokenInterceptor', () => {
  async function signedIn() {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([accessTokenInterceptor])),
        provideHttpClientTesting(),
        provideApi(''),
        provideRouter([]),
      ],
    });
    const session = TestBed.inject(Session);
    const http = TestBed.inject(HttpTestingController);
    const login = session.login('anna@example.com', 'correct horse battery');
    http
      .expectOne('/api/auth/login')
      .flush({ accessToken: 'access-1', expiresIn: 900, status: 'AUTHENTICATED' });
    await login;
    return { client: TestBed.inject(HttpClient), http };
  }

  it('sends the access token to the api', async () => {
    const { client, http } = await signedIn();

    client.get('/api/invoices').subscribe();

    expect(http.expectOne('/api/invoices').request.headers.get('Authorization')).toBe(
      'Bearer access-1',
    );
  });

  it('does not send it to the public auth endpoints', async () => {
    const { client, http } = await signedIn();

    client.post('/api/auth/refresh', null).subscribe();

    expect(http.expectOne('/api/auth/refresh').request.headers.has('Authorization')).toBe(false);
  });

  it('refreshes once and retries when the access token is rejected', async () => {
    const { client, http } = await signedIn();

    const response = firstValueFrom(client.get('/api/invoices'));
    http.expectOne('/api/invoices').flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();
    http.expectOne('/api/auth/refresh').flush({ accessToken: 'access-2', expiresIn: 900 });
    await settle();
    const retry = http.expectOne('/api/invoices');
    expect(retry.request.headers.get('Authorization')).toBe('Bearer access-2');
    retry.flush(['invoice']);

    expect(await response).toEqual(['invoice']);
  });

  it('retries with a token that was refreshed meanwhile instead of refreshing again', async () => {
    const { client, http } = await signedIn();

    const response = firstValueFrom(client.get('/api/invoices'));
    const refresh = TestBed.inject(Session).refresh();
    await settle();
    http.expectOne('/api/auth/refresh').flush({ accessToken: 'access-2', expiresIn: 900 });
    await refresh;
    http.expectOne('/api/invoices').flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();

    http.expectNone('/api/auth/refresh');
    const retry = http.expectOne('/api/invoices');
    expect(retry.request.headers.get('Authorization')).toBe('Bearer access-2');
    retry.flush(['invoice']);
    expect(await response).toEqual(['invoice']);
  });

  async function switchTo(organizationId: string) {
    const selected = TestBed.inject(Session).selectOrganization(organizationId);
    answerSelection(organizationId);
    await selected;
  }

  const DOCUMENTS = '/api/organizations/current/documents';

  it('retries a call in the organization after a refresh in the same organization', async () => {
    const { client, http } = await signedIn();
    await switchTo('org-a');

    const response = firstValueFrom(client.post(DOCUMENTS, 'a.pdf'));
    http.expectOne(DOCUMENTS).flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();
    http
      .expectOne('/api/auth/refresh')
      .flush({ accessToken: accessToken('user-1', 'org-a'), expiresIn: 900 });
    await settle();
    http.expectOne(DOCUMENTS).flush({ id: 'doc-1' });

    expect(await response).toEqual({ id: 'doc-1' });
  });

  it('does not retry in another organization the member switched to meanwhile', async () => {
    const { client, http } = await signedIn();
    await switchTo('org-a');

    const response = firstValueFrom(client.post(DOCUMENTS, 'a.pdf'));
    const rejected = expect(response).rejects.toMatchObject({ status: 401 });
    await switchTo('org-b');
    http.expectOne(DOCUMENTS).flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();

    await rejected;
    http.expectNone(DOCUMENTS);
  });

  it('does not retry in another organization switched to during the refresh', async () => {
    const { client, http } = await signedIn();
    await switchTo('org-a');

    const response = firstValueFrom(client.post(DOCUMENTS, 'a.pdf'));
    const rejected = expect(response).rejects.toMatchObject({ status: 401 });
    http.expectOne(DOCUMENTS).flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();
    const refresh = http.expectOne('/api/auth/refresh');
    await switchTo('org-b');
    refresh.flush({ accessToken: accessToken('user-1', 'org-a'), expiresIn: 900 });
    await settle();

    await rejected;
    http.expectNone(DOCUMENTS);
  });

  // Another account signed in meanwhile, such as in another tab sharing the refresh cookie.
  it('does not retry as another account in the same organization', async () => {
    const { client, http } = await signedIn();
    await switchTo('org-a');

    const response = firstValueFrom(client.post(DOCUMENTS, 'a.pdf'));
    const rejected = expect(response).rejects.toMatchObject({ status: 401 });
    http.expectOne(DOCUMENTS).flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();
    http
      .expectOne('/api/auth/refresh')
      .flush({ accessToken: accessToken('user-2', 'org-a'), expiresIn: 900 });
    await settle();

    await rejected;
    http.expectNone(DOCUMENTS);
  });

  // Such as the list of organizations: it acts in none of them, so a switch changes nothing for it.
  it('retries a call outside the organization after a switch', async () => {
    const { client, http } = await signedIn();
    await switchTo('org-a');

    const response = firstValueFrom(client.get('/api/organizations'));
    await switchTo('org-b');
    http.expectOne('/api/organizations').flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();
    http.expectOne('/api/organizations').flush([]);

    expect(await response).toEqual([]);
  });

  it('does not refresh for calls whose rejection is expected', async () => {
    const { client, http } = await signedIn();

    const response = firstValueFrom(
      client.post('/api/auth/logout', null, {
        context: new HttpContext().set(SKIP_REFRESH, true),
      }),
    );
    // Expected before the 401 arrives: a rejection without a handler during settle() is an error.
    const rejected = expect(response).rejects.toBeDefined();
    http.expectOne('/api/auth/logout').flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();

    await rejected;
    http.expectNone('/api/auth/refresh');
  });

  it('sends the user to the login when the refresh fails too', async () => {
    const { client, http } = await signedIn();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    const response = firstValueFrom(client.get('/api/invoices'));
    http.expectOne('/api/invoices').flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();
    http.expectOne('/api/auth/refresh').flush(null, { status: 401, statusText: 'Unauthorized' });

    await expect(response).rejects.toBeDefined();
    expect(navigate).toHaveBeenCalledWith(['/login'], expect.anything());
  });
});
