import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, Routes } from '@angular/router';
import { provideApi } from './api';
import { routes } from './app.routes';
import { Session } from './auth/session';
import { pagePath } from './shell/page-path';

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

  // A chart's page leads back up to the list, rather than naming the list as the page shown.
  it('links the charts of accounts from the page of a chart', async () => {
    await navigate('/charts/copies/copy-1', true);
    expect(pagePath(TestBed.inject(Router).routerState.snapshot.root)).toEqual([
      { label: 'Charts of accounts', link: ['/', 'charts'], current: false },
    ]);
  });

  // Each page is loaded on demand: a wrong import would only show when someone opens the page.
  it('loads the page each path names', async () => {
    const pages: Record<string, unknown> = {};
    const collect = async (list: Routes, prefix: string) => {
      for (const route of list) {
        const path = [prefix, route.path].filter(Boolean).join('/');
        if (route.loadComponent) {
          // A page with pages inside it is their frame.
          pages[(path || '/') + (route.children ? ' frame' : '')] = await route.loadComponent();
        }
        await collect(route.children ?? [], path);
      }
    };
    await collect(routes, '');

    expect(pages).toEqual({
      login: (await import('./auth/login')).Login,
      'sign-up': (await import('./auth/sign-up')).SignUp,
      'forgot-password': (await import('./auth/forgot-password')).ForgotPassword,
      'reset-password': (await import('./auth/reset-password')).ResetPassword,
      'complete-registration': (await import('./auth/complete-registration')).CompleteRegistration,
      invitations: (await import('./organization/invitation')).Invitation,
      'organizations/new': (await import('./organization/create-organization')).CreateOrganization,
      'ui-preview': (await import('./ui/preview/ui-preview')).UiPreview,
      '/ frame': (await import('./shell/shell')).Shell,
      '/': (await import('./home')).Home,
      inbox: (await import('./document/inbox')).Inbox,
      'inbox/upload': (await import('./document/upload')).Upload,
      invoices: (await import('./invoice/invoices')).Invoices,
      charts: (await import('./chart/charts')).Charts,
      'charts/standards/:chart': (await import('./chart/chart-view')).ChartView,
      'charts/copies/:id': (await import('./chart/chart-view')).ChartView,
      members: (await import('./organization/members')).Members,
      'audit-log': (await import('./organization/audit-log')).AuditLog,
      settings: (await import('./settings/settings')).Settings,
    });
  });

  // Leaving the upload page while files are still to upload asks first (design canvas, W1).
  it('asks the upload page before leaving it, waiting for its answer', async () => {
    const upload = routes
      .flatMap((route) => route.children ?? [])
      .find((route) => route.path === 'inbox/upload')!;
    const leave = upload.canDeactivate![0] as (page: {
      mayLeave: () => boolean | Promise<boolean>;
    }) => boolean | Promise<boolean>;

    expect(leave({ mayLeave: () => true })).toBe(true);
    // While the page asks, the answer is a promise: staying must not count as leaving.
    expect(await leave({ mayLeave: () => Promise.resolve(false) })).toBe(false);
    expect(await leave({ mayLeave: () => Promise.resolve(true) })).toBe(true);
  });

  // Leaving the settings with changes not saved asks first, as a section does when another opens.
  it('asks the settings page before leaving it, waiting for its answer', async () => {
    const settings = routes
      .flatMap((route) => route.children ?? [])
      .find((route) => route.path === 'settings')!;
    const leave = settings.canDeactivate![0] as (page: {
      mayLeave: () => boolean | Promise<boolean>;
    }) => boolean | Promise<boolean>;

    expect(leave({ mayLeave: () => true })).toBe(true);
    expect(await leave({ mayLeave: () => Promise.resolve(false) })).toBe(false);
  });
});
