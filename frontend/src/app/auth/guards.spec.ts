import { TestBed } from '@angular/core/testing';
import { PartialMatchRouteSnapshot, Route, Router, UrlSegment, UrlTree } from '@angular/router';
import { signedIn, signedOut } from './guards';
import { Session } from './session';
import { authPageProviders } from './testing';

describe('guards', () => {
  function run(guard: typeof signedIn, path: string, authenticated: boolean) {
    TestBed.configureTestingModule({ providers: authPageProviders });
    vi.spyOn(TestBed.inject(Session), 'authenticated').mockReturnValue(authenticated);
    const segments = path ? [new UrlSegment(path, {})] : [];
    const result = TestBed.runInInjectionContext(() =>
      guard({} as Route, segments, {} as PartialMatchRouteSnapshot),
    );
    return result instanceof UrlTree ? TestBed.inject(Router).serializeUrl(result) : result;
  }

  it('sends signed-out users to the login and remembers where they wanted to go', () => {
    expect(run(signedIn, 'invoices', false)).toBe('/login?returnUrl=%2Finvoices');
  });

  it('lets signed-in users in', () => {
    expect(run(signedIn, 'invoices', true)).toBe(true);
  });

  it('sends signed-in users past the login', () => {
    expect(run(signedOut, 'login', true)).toBe('/');
  });

  it('lets signed-out users see the login', () => {
    expect(run(signedOut, 'login', false)).toBe(true);
  });
});
