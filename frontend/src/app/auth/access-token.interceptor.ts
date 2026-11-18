import {
  HttpErrorResponse,
  HttpInterceptorFn,
  HttpRequest,
  HttpStatusCode,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { Session } from './session';
import { SKIP_REFRESH } from './skip-refresh';
import { tokenClaims } from './token-claims';

// The operations without a security requirement in backend/openapi.yaml (checked by a test). They
// get no token, and their 401 (e.g. a wrong password at login) must not start a refresh and retry.
export const PUBLIC_ENDPOINTS = new Set([
  '/api/auth/register',
  '/api/auth/registration-preview',
  '/api/auth/complete-registration',
  '/api/auth/login',
  '/api/auth/refresh',
  '/api/auth/request-password-reset',
  '/api/auth/reset-password',
  '/api/invitations/preview',
  '/api/invitations/register',
  '/api/invitations/decline',
]);

// Calls that act in the organization the token names, not in one of the URL.
const IN_ORGANIZATION = '/api/organizations/current/';

/**
 * Sends the access token with every API call. When the server rejects it, refreshes once and
 * retries, but only as the account, and in the organization, the call was sent for.
 */
export const accessTokenInterceptor: HttpInterceptorFn = (request, next) => {
  const session = inject(Session);
  const token = session.accessToken();

  if (!request.url.startsWith('/api/') || PUBLIC_ENDPOINTS.has(request.url) || !token) {
    return next(request);
  }

  if (request.context.get(SKIP_REFRESH)) {
    return next(withToken(request, token));
  }

  // The token, not the URL, names who acts and in which organization. Retried with the token of
  // another account signed in meanwhile, the call would act as that person (the audit log would
  // name them); after a switch of organization, an upload would land in another client's inbox. It
  // fails instead, as it would without a retry.
  const sent = tokenClaims(token);
  const actsAsSent = (other: string) => {
    const now = tokenClaims(other);
    return (
      now.user === sent.user &&
      (now.organization === sent.organization || !request.url.startsWith(IN_ORGANIZATION))
    );
  };

  return next(withToken(request, token)).pipe(
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse) || error.status !== HttpStatusCode.Unauthorized) {
        return throwError(() => error);
      }
      // Another call may have refreshed while this one was under way: use its token.
      const current = session.accessToken();
      if (current && current !== token) {
        return actsAsSent(current) ? next(withToken(request, current)) : throwError(() => error);
      }
      return from(session.refresh()).pipe(
        switchMap((refreshed) => {
          const newToken = session.accessToken();
          // The session sends the user to the login if the refresh ended it.
          if (!refreshed || !newToken || !actsAsSent(newToken)) {
            return throwError(() => error);
          }
          return next(withToken(request, newToken));
        }),
      );
    }),
  );
};

function withToken(request: HttpRequest<unknown>, token: string) {
  return request.clone({ setHeaders: { Authorization: `Bearer ${token}` } });
}
