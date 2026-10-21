import { Routes } from '@angular/router';

export const routes: Routes = [
  // TODO(#18): redirect to the login page once it exists.
  { path: '', pathMatch: 'full', redirectTo: 'sign-up' },
  {
    path: 'sign-up',
    title: $localize`Sign up · rechnum`,
    loadComponent: () => import('./auth/sign-up').then((m) => m.SignUp),
  },
  {
    // The path is part of the emailed link (IdentityMailer in the backend).
    path: 'complete-registration',
    title: $localize`Choose your password · rechnum`,
    loadComponent: () => import('./auth/complete-registration').then((m) => m.CompleteRegistration),
  },
  // Development only: the production build sets ngDevMode to false and drops this route and its chunk.
  ...(ngDevMode
    ? [
        {
          path: 'ui-preview',
          loadComponent: () => import('./ui/preview/ui-preview').then((m) => m.UiPreview),
        },
      ]
    : []),
];
