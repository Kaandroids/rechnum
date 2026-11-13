import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { PATH_LABEL, pagePath } from './page-path';

@Component({ template: '<router-outlet />', imports: [RouterOutlet] })
class Outlet {}

describe('pagePath', () => {
  async function pathAt(url: string) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: '',
            component: Outlet,
            children: [
              { path: '', component: Outlet, data: { [PATH_LABEL]: 'Overview' } },
              {
                path: 'invoices',
                data: { [PATH_LABEL]: 'Invoices' },
                children: [
                  { path: '', component: Outlet },
                  {
                    path: ':number',
                    resolve: { [PATH_LABEL]: () => 'RE-2026-0142' },
                    children: [
                      { path: '', component: Outlet },
                      { path: 'edit', component: Outlet },
                    ],
                  },
                ],
              },
              {
                path: 'settings',
                data: { [PATH_LABEL]: 'Settings' },
                children: [{ path: '', component: Outlet, data: { [PATH_LABEL]: 'General' } }],
              },
              {
                path: 'clients/:id',
                component: Outlet,
                data: { [PATH_LABEL]: 'Client' },
                resolve: { [PATH_LABEL]: () => ({ name: 'Muster GmbH' }) },
              },
            ],
          },
        ]),
      ],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    return pagePath(router.routerState.snapshot.root);
  }

  it('takes the section from the route data', async () => {
    expect(await pathAt('/')).toEqual([{ label: 'Overview', link: ['/'], current: true }]);
  });

  it('links the section and ends with the object from a resolver', async () => {
    expect(await pathAt('/invoices/42')).toEqual([
      { label: 'Invoices', link: ['/', 'invoices'], current: false },
      { label: 'RE-2026-0142', link: ['/', 'invoices', '42'], current: true },
    ]);
  });

  it('does not repeat a label that an empty child path inherits', async () => {
    expect(await pathAt('/invoices')).toEqual([
      { label: 'Invoices', link: ['/', 'invoices'], current: true },
    ]);
  });

  it('links the last part when the page lies below it', async () => {
    expect((await pathAt('/invoices/42/edit')).at(-1)).toEqual({
      label: 'RE-2026-0142',
      link: ['/', 'invoices', '42'],
      current: false,
    });
  });

  it('lets an empty child path with its own label name the page', async () => {
    expect(await pathAt('/settings')).toEqual([
      { label: 'General', link: ['/', 'settings'], current: true },
    ]);
  });

  it('keeps an encoded slash inside its segment', async () => {
    expect((await pathAt('/invoices/A%2FB')).at(-1)?.link).toEqual(['/', 'invoices', 'A/B']);
  });

  it('falls back to the data label when a resolver yields no text', async () => {
    expect((await pathAt('/clients/7')).at(-1)?.label).toBe('Client');
  });
});
