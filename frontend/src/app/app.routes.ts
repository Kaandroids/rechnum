import { inject, Injector } from '@angular/core';
import { Routes } from '@angular/router';
import { signedIn, signedOut } from './auth/guards';
import { Session } from './auth/session';
import { PATH_LABEL } from './shell/page-path';

export const routes: Routes = [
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
    path: 'forgot-password',
    title: $localize`Forgot password · rechnum`,
    canMatch: [signedOut],
    loadComponent: () => import('./auth/forgot-password').then((m) => m.ForgotPassword),
  },
  {
    // The path is part of the emailed link (IdentityMailer in the backend).
    path: 'reset-password',
    title: $localize`Choose a new password · rechnum`,
    loadComponent: () => import('./auth/reset-password').then((m) => m.ResetPassword),
  },
  {
    // The path is part of the emailed link (IdentityMailer in the backend).
    path: 'complete-registration',
    title: $localize`Set up your account · rechnum`,
    loadComponent: () => import('./auth/complete-registration').then((m) => m.CompleteRegistration),
  },
  {
    // The path is part of the emailed link (OrganizationMailer in the backend). Open to everyone: the
    // invitee may be signed in, signed out or have no account yet.
    path: 'invitations',
    title: $localize`Invitation · rechnum`,
    loadComponent: () => import('./organization/invitation').then((m) => m.Invitation),
  },
  {
    path: 'organizations/new',
    title: $localize`Create an organization · rechnum`,
    canMatch: [signedIn],
    loadComponent: () =>
      import('./organization/create-organization').then((m) => m.CreateOrganization),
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
  // Last: its empty path matches every URL, and its guard would send signed-out visitors of the
  // pages above to the login.
  {
    path: '',
    canMatch: [signedIn],
    loadComponent: () => import('./shell/shell').then((m) => m.Shell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: 'rechnum',
        data: { [PATH_LABEL]: $localize`Overview` },
        loadComponent: () => import('./home').then((m) => m.Home),
      },
      {
        path: 'inbox',
        title: $localize`Inbox · rechnum`,
        data: { [PATH_LABEL]: $localize`Inbox` },
        loadComponent: () => import('./document/inbox').then((m) => m.Inbox),
      },
      {
        path: 'inbox/upload',
        title: $localize`Upload documents · rechnum`,
        data: { [PATH_LABEL]: $localize`Upload` },
        loadComponent: () => import('./document/upload').then((m) => m.Upload),
        // Leaving drops the files still to upload: asked first (design canvas, W1). Not after the
        // session ended, which nothing could upload in anyway.
        // Loaded when asked, like the page: the question's dialog stays out of the first download.
        canDeactivate: [
          () => {
            if (!inject(Session).authenticated()) {
              return true;
            }
            const injector = inject(Injector);
            return import('./document/uploads-under-way').then((m) =>
              injector.get(m.UploadsUnderWay).mayLeave(),
            );
          },
        ],
      },
      {
        path: 'members',
        title: $localize`Members · rechnum`,
        data: { [PATH_LABEL]: $localize`Members` },
        loadComponent: () => import('./organization/members').then((m) => m.Members),
      },
      {
        path: 'audit-log',
        title: $localize`Audit log · rechnum`,
        data: { [PATH_LABEL]: $localize`Audit log` },
        loadComponent: () => import('./organization/audit-log').then((m) => m.AuditLog),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
