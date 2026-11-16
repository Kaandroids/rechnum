import { InjectionToken } from '@angular/core';

/** What the session and the organizations need of a browser storage. */
export type KeptValues = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * Where the session and the organizations keep what a reload needs. Looked up on every use, inside
 * the caller's `try`: browsers refuse access to storage in some settings (private browsing, blocked
 * site data). The gallery of screen states gives its own, so it never touches the app's (ADR 0029).
 */
export interface BrowserStorage {
  /** Shared by the browser's tabs, like `localStorage`. */
  local(): KeptValues;
  /** This tab's own, like `sessionStorage`. */
  tab(): KeptValues;
}

export const BROWSER_STORAGE = new InjectionToken<BrowserStorage>('BrowserStorage', {
  providedIn: 'root',
  factory: () => ({ local: () => localStorage, tab: () => sessionStorage }),
});
