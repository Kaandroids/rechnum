import {
  HttpErrorResponse,
  HttpInterceptorFn,
  HttpRequest,
  HttpStatusCode,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { Session } from './session';

// The same list as PUBLIC_AUTH_ENDPOINTS in the backend's SecurityConfiguration. A refresh happens
// because the access token has expired, so sending it there would only be noise.
const PUBLIC_ENDPOINTS = new Set([
  '/api/auth/register',
  '/api/auth/complete-registration',
  '/api/auth/login',
  '/api/auth/refresh',
  '/api/auth/request-password-reset',
  '/api/auth/reset-password',
]);

/**
 * Sends the access token with every API call. When the server rejects it, refreshes once and
 * retries; if that fails too, the session is over and the user signs in again.
 */
export const accessTokenInterceptor: HttpInterceptorFn = (request, next) => {
  const session = inject(Session);
  const router = inject(Router);
  const token = session.accessToken();

  if (!request.url.startsWith('/api/') || PUBLIC_ENDPOINTS.has(request.url) || !token) {
    return next(request);
  }

  return next(withToken(request, token)).pipe(
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse) || error.status !== HttpStatusCode.Unauthorized) {
        return throwError(() => error);
      }
      return from(session.refresh()).pipe(
        switchMap((refreshed) => {
          const newToken = session.accessToken();
          if (!refreshed || !newToken) {
            // A failed refresh that kept the session was a passing problem, not the end of it.
            if (!session.authenticated()) {
              router.navigate(['/login'], { queryParams: { returnUrl: router.url } });
            }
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
