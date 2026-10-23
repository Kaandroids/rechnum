import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideApi } from './api';
import { routes } from './app.routes';
import { Session } from './auth/session';

describe('routes', () => {
  async function navigate(url: string, authenticated: boolean) {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideApi(''),
        provideRouter(routes),
      ],
    });
    vi.spyOn(TestBed.inject(Session), 'authenticated').mockReturnValue(authenticated);
    const router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    return router.url;
  }

  it('shows signed-out visitors the pages before sign-in', async () => {
    expect(await navigate('/sign-up', false)).toBe('/sign-up');
  });

  it('sends signed-out visitors of the app to the login', async () => {
    expect(await navigate('/', false)).toBe('/login?returnUrl=%2F');
  });

  it('shows signed-in users the app', async () => {
    expect(await navigate('/', true)).toBe('/');
  });

  it('lets signed-in users create an organization', async () => {
    expect(await navigate('/organizations/new', true)).toBe('/organizations/new');
  });

  it('sends unknown pages to the start', async () => {
    expect(await navigate('/unknown', true)).toBe('/');
  });
});
