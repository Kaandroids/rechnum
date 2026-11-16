import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { inject } from '@angular/core';
import { Routes } from '@angular/router';
import {
  AccountService,
  AuthService,
  InvitationsService,
  MembersService,
  OrganizationsService,
} from '../api';
import { Account } from '../auth/account';
import { BROWSER_STORAGE, BrowserStorage, KeptValues } from '../auth/browser-storage';
import { Session } from '../auth/session';
import { Organizations } from '../organization/organizations';
import { Shell } from '../shell/shell';
import { galleryApi } from './gallery-api';
import { Gallery } from './gallery';
import { GalleryState } from './gallery-state';

/**
 * The gallery of screen states (ADR 0029). Its own instances of the session and the services the
 * shell uses, talking to fixed answers instead of the backend and keeping what they store in
 * memory, so the real shell draws around each screen with a fixed user and organization; the app's
 * own session and what it keeps in the browser are left alone.
 */
export const MOCK_UI_ROUTES: Routes = [
  {
    path: '',
    providers: [
      provideHttpClient(withFetch(), withInterceptors([galleryApi])),
      AuthService,
      AccountService,
      OrganizationsService,
      InvitationsService,
      MembersService,
      { provide: BROWSER_STORAGE, useFactory: galleryStorage },
      Session,
      Account,
      Organizations,
    ],
    children: [
      { path: '', pathMatch: 'full', title: 'Screen states · rechnum', component: Gallery },
      {
        path: '',
        // Signed in as the gallery's user, in its first organization, before the shell draws.
        canActivate: [
          async () => {
            const session = inject(Session);
            const organizations = inject(Organizations);
            await session.refresh();
            await organizations.selectAny();
            return true;
          },
        ],
        component: Shell,
        children: [
          { path: ':screen/:state', title: 'Screen state · rechnum', component: GalleryState },
        ],
      },
    ],
  },
];

/** Kept for as long as the gallery is open; nothing reaches the browser's storage. */
function galleryStorage(): BrowserStorage {
  const local = inMemory();
  const tab = inMemory();
  return { local: () => local, tab: () => tab };
}

function inMemory(): KeptValues {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}
