import { Routes } from '@angular/router';
import { signedIn, signedOut } from './auth/guards';
import type { Upload } from './document/upload';
import type { Settings } from './settings/settings';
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
        // Leaving drops the files still to upload: the page asks first (design canvas, W1). Asked
        // through the page, so the question's code stays out of the first download.
        canDeactivate: [(upload: Upload) => upload.mayLeave()],
      },
      {
        path: 'invoices',
        title: $localize`Invoices · rechnum`,
        data: { [PATH_LABEL]: $localize`Invoices` },
        loadComponent: () => import('./invoice/invoices').then((m) => m.Invoices),
      },
      {
        // A chart's own page has no label of its own: the path leads back up to the list.
        path: 'charts',
        data: { [PATH_LABEL]: $localize`Charts of accounts` },
        children: [
          {
            path: '',
            title: $localize`Charts of accounts · rechnum`,
            loadComponent: () => import('./chart/charts').then((m) => m.Charts),
          },
          {
            path: 'standards/:chart',
            title: $localize`Chart of accounts · rechnum`,
            loadComponent: () => import('./chart/chart-view').then((m) => m.ChartView),
          },
          {
            path: 'copies/:id',
            title: $localize`Chart of accounts · rechnum`,
            loadComponent: () => import('./chart/chart-view').then((m) => m.ChartView),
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
      {
        path: 'settings',
        title: $localize`Settings · rechnum`,
        data: { [PATH_LABEL]: $localize`Settings` },
        loadComponent: () => import('./settings/settings').then((m) => m.Settings),
        // Leaving drops changes not saved yet: the page asks first, as the upload page does.
        canDeactivate: [(settings: Settings) => settings.mayLeave()],
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
