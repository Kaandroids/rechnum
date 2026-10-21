import { inject } from '@angular/core';
import { CanMatchFn, Router } from '@angular/router';
import { Session } from './session';

/** Lets only signed-in users in; others sign in first and then come back. */
export const signedIn: CanMatchFn = (_route, segments) => {
  if (inject(Session).authenticated()) {
    return true;
  }
  const returnUrl = '/' + segments.map((segment) => segment.path).join('/');
  return inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl } });
};

/** Sends signed-in users past the sign-in and sign-up pages. */
export const signedOut: CanMatchFn = () =>
  inject(Session).authenticated() ? inject(Router).createUrlTree(['/']) : true;
