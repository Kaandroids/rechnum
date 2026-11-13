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
                    component: Outlet,
                    resolve: { [PATH_LABEL]: () => 'RE-2026-0142' },
                  },
                ],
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
    expect(await pathAt('/')).toEqual([{ label: 'Overview', url: '/' }]);
  });

  it('links the section and ends with the object from a resolver', async () => {
    expect(await pathAt('/invoices/42')).toEqual([
      { label: 'Invoices', url: '/invoices' },
      { label: 'RE-2026-0142', url: '/invoices/42' },
    ]);
  });

  it('does not repeat a label that an empty child path inherits', async () => {
    expect(await pathAt('/invoices')).toEqual([{ label: 'Invoices', url: '/invoices' }]);
  });
});
