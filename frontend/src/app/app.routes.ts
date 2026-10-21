import { Routes } from '@angular/router';
import { signedIn, signedOut } from './auth/guards';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'rechnum',
    canMatch: [signedIn],
    loadComponent: () => import('./home').then((m) => m.Home),
  },
  {
    path: 'login',
    title: $localize`Sign in · rechnum`,
    canMatch: [signedOut],
    loadComponent: () => import('./auth/login').then((m) => m.Login),
  },
  {
    path: 'sign-up',
    title: $localize`Sign up · rechnum`,
    canMatch: [signedOut],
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
  { path: '**', redirectTo: '' },
];
