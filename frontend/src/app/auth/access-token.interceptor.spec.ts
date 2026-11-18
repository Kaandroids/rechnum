import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { provideApi } from '../api';
import { accessTokenInterceptor } from './access-token.interceptor';
import { Session } from './session';
import { SKIP_REFRESH } from './skip-refresh';
import { settle } from './testing';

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

  async function switchTo(session: Session, http: HttpTestingController, organizationId: string) {
    const selected = session.selectOrganization(organizationId);
    http
      .expectOne('/api/auth/organization')
      .flush({ accessToken: `access-${organizationId}`, expiresIn: 900 });
    await selected;
  }

  it('does not retry in another organization the member switched to meanwhile', async () => {
    const { client, http } = await signedIn();
    const session = TestBed.inject(Session);
    await switchTo(session, http, 'org-a');

    const response = firstValueFrom(client.post('/api/organizations/current/documents', 'a.pdf'));
    const rejected = expect(response).rejects.toMatchObject({ status: 401 });
    await switchTo(session, http, 'org-b');
    http
      .expectOne('/api/organizations/current/documents')
      .flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();

    await rejected;
    http.expectNone('/api/organizations/current/documents');
    http.expectNone('/api/auth/refresh');
  });

  it('does not retry in another organization switched to during the refresh', async () => {
    const { client, http } = await signedIn();
    const session = TestBed.inject(Session);
    await switchTo(session, http, 'org-a');

    const response = firstValueFrom(client.post('/api/organizations/current/documents', 'a.pdf'));
    const rejected = expect(response).rejects.toMatchObject({ status: 401 });
    http
      .expectOne('/api/organizations/current/documents')
      .flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();
    const refresh = http.expectOne('/api/auth/refresh');
    await switchTo(session, http, 'org-b');
    refresh.flush({ accessToken: 'access-a2', expiresIn: 900 });
    await settle();

    await rejected;
    http.expectNone('/api/organizations/current/documents');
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
