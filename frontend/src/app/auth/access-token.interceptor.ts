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

/**
 * Sends the access token with every API call. When the server rejects it, refreshes once and
 * retries.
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

  return next(withToken(request, token)).pipe(
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse) || error.status !== HttpStatusCode.Unauthorized) {
        return throwError(() => error);
      }
      // Another call may have refreshed while this one was under way: use its token.
      const current = session.accessToken();
      if (current && current !== token) {
        return next(withToken(request, current));
      }
      return from(session.refresh()).pipe(
        switchMap((refreshed) => {
          const newToken = session.accessToken();
          // The session sends the user to the login if the refresh ended it.
          if (!refreshed || !newToken) {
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
