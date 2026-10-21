import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideApi } from './api';
import { routes } from './app.routes';
import { accessTokenInterceptor } from './auth/access-token.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // Query parameters such as the token in emailed links arrive as component inputs.
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withFetch(), withInterceptors([accessTokenInterceptor])),
    // Relative URLs: the API is served on the frontend's own origin (ADR 0005). Without this, the
    // generated client would call http://localhost.
    provideApi(''),
  ],
};
