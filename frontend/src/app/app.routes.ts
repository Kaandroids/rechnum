import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: 'sign-up',
    title: $localize`Sign up · rechnum`,
    loadComponent: () => import('./auth/sign-up').then((m) => m.SignUp),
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
