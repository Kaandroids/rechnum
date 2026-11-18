import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter, withComponentInputBinding, withRouterConfig } from '@angular/router';
import { provideApi } from './api';
import { routes } from './app.routes';
import { accessTokenInterceptor } from './auth/access-token.interceptor';
import { Session } from './auth/session';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // Query parameters such as the token in emailed links arrive as component inputs.
    provideRouter(
      routes,
      withComponentInputBinding(),
      // A navigation cancelled by a question, such as Back while files upload, keeps the history
      // as it was instead of replacing the previous entry with the current page.
      withRouterConfig({ canceledNavigationResolution: 'computed' }),
    ),
    provideHttpClient(withFetch(), withInterceptors([accessTokenInterceptor])),
    // Relative URLs: the API is served on the frontend's own origin (ADR 0005). Without this, the
    // generated client would call http://localhost.
    provideApi(''),
    // A reload loses the in-memory access token (ADR 0006): restore it before the first route is
    // matched, so guards know whether the user is signed in.
    provideAppInitializer(() => inject(Session).restore()),
  ],
};
