import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { HttpContext, HttpStatusCode } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom, timeout } from 'rxjs';
import { AuthService, LoginResponse } from '../api';
import { apiFailure } from './api-failure';
import { BROWSER_STORAGE, BrowserStorage } from './browser-storage';
import { SKIP_REFRESH } from './skip-refresh';

// Refreshed this long before it expires, so requests in flight do not run into an expired token.
const REFRESH_AHEAD_MS = 60_000;

const REFRESH_LOCK = 'rechnum-refresh';

// The app waits for the refresh on start, so it must not hang on an unresponsive backend.
const REFRESH_TIMEOUT_MS = 10_000;

// Remembers that this browser had a session, so visitors without one skip the refresh on start: it
// would only fail, delay the first page and count against the per-IP refresh limit (ADR 0013).
// A flag only; tokens never go to storage (ADR 0006).
const SESSION_HINT_KEY = 'rechnum.had-session';
// Per tab, like the selection itself: a reload keeps it and other tabs do not see it. A new tab
// starts without it, except a duplicated one, which browsers give a copy.
const ORGANIZATION_KEY = 'rechnum.organization';

// After a failure that says nothing about the session (network, 5xx), the next attempt.
const RETRY_AFTER_TRANSIENT_FAILURE_MS = 15_000;

/**
 * The signed-in session. The access token lives in memory only, never in storage a script could
 * read after an XSS (ADR 0006); a reload restores it from the HttpOnly refresh cookie.
 */
@Injectable({ providedIn: 'root' })
export class Session {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  private readonly token = signal<string | null>(null);
  readonly authenticated = computed(() => this.token() !== null);
  /** The signed-in user's id (the token's subject), for what the browser keeps per user. */
  readonly userId = computed(() => subject(this.token()));

  // Selected per tab, not per session: other tabs keep working in theirs (ADR 0019). A reload asks
  // the restored session for the same one.
  private readonly storage = inject(BROWSER_STORAGE);
  private readonly stored = readOrganization(this.storage);
  private readonly organization = signal<string | null>(this.stored?.organizationId ?? null);
  // Who selected it: a refusal means a lost membership only for that user, not for another
  // account that signed in since, e.g. in another tab.
  private organizationOwner = this.stored?.user ?? null;
  /** The organization the access token acts in, if one is selected. */
  readonly organizationId = this.organization.asReadonly();
  private readonly lost = signal(false);
  /**
   * The selected organization was refused because the user is no longer a member there, e.g. on a
   * reload after being removed. The session goes on without one until another is selected.
   */
  readonly organizationLost = this.lost.asReadonly();

  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private refreshing: Promise<boolean> | null = null;
  // Counts ended sessions, so a refresh answered after a logout cannot bring the session back.
  private ended = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.refreshTimer));
  }

  accessToken(): string | null {
    return this.token();
  }

  async login(email: string, password: string): Promise<void> {
    const response = await firstValueFrom(this.auth.login({ email, password }));
    // TODO(#20): handle the second factor once the API can ask for one.
    if (response.status !== LoginResponse.StatusEnum.Authenticated) {
      throw new Error(`Unsupported login status ${response.status}`);
    }
    // A sign-in starts without an organization; one the tab remembers may be another account's.
    this.setOrganization(null);
    this.start(response.accessToken, response.expiresIn);
  }

  /** Gets an access token that acts in the given organization (ADR 0019). */
  async selectOrganization(organizationId: string): Promise<void> {
    const endedBefore = this.ended;
    const response = await firstValueFrom(this.auth.selectOrganization({ organizationId }));
    if (this.ended !== endedBefore) {
      return;
    }
    this.setOrganization(organizationId);
    this.start(response.accessToken, response.expiresIn);
  }

  /**
   * Goes on without an organization after leaving it (#180): the next token acts in none, and the
   * tab does not take the left one for a lost membership.
   */
  async leaveOrganization(): Promise<boolean> {
    // A refresh still running acts in the left organization; joining it would keep its token.
    await this.refreshing;
    this.setOrganization(null);
    const refreshed = await this.refresh();
    // Its answer may have been a refusal for the left organization, which is no lost membership.
    this.lost.set(false);
    return refreshed;
  }

  /** Restores the session after a reload, if this browser had one. */
  async restore(): Promise<void> {
    if (readHint(this.storage)) {
      await this.refresh();
    }
  }

  /**
   * Gets a new access token with the refresh cookie. Concurrent calls share one request, and tabs
   * take turns: they share the cookie, and a token presented twice can end the session (ADR 0011).
   */
  refresh(): Promise<boolean> {
    this.refreshing ??= this.refreshOnce().finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  /**
   * Ends the session on the server first: forgetting it only locally would leave the refresh cookie
   * valid, and the next page load would sign the user back in.
   */
  async logout(): Promise<void> {
    await firstValueFrom(this.auth.logout());
    this.end();
  }

  /**
   * Ends this browser's session before another account takes over: after a password reset, which
   * has ended the reset account's sessions, or before completing a registration, which signs the
   * new account in (ADR 0023). A session of any account ends on the server too, so its refresh
   * cookie cannot sign it back in, and answers still on their way for it are dropped.
   */
  async endForAnotherAccount(): Promise<void> {
    if (this.token()) {
      try {
        await firstValueFrom(
          this.auth.logout('body', false, { context: new HttpContext().set(SKIP_REFRESH, true) }),
        );
      } catch {
        // Rejected when the session has already ended, e.g. by the password reset.
      }
    }
    this.end();
  }

  /** Forgets the session locally, e.g. when the server no longer accepts it. */
  end() {
    this.ended++;
    clearTimeout(this.refreshTimer);
    this.token.set(null);
    this.setOrganization(null);
    this.lost.set(false);
    writeHint(this.storage, false);
  }

  private async refreshOnce(): Promise<boolean> {
    const endedBefore = this.ended;
    // The new access token has to act in the same organization as the one it replaces.
    const organizationId = this.organization();
    try {
      const response = await inTurnWithOtherTabs(() =>
        firstValueFrom(this.auth.refresh({ organizationId }).pipe(timeout(REFRESH_TIMEOUT_MS))),
      );
      if (this.ended !== endedBefore) {
        return false;
      }
      // An organization selected meanwhile came with a fresh token of its own.
      if (this.organization() === organizationId) {
        this.start(response.accessToken, response.expiresIn);
      }
      return true;
    } catch (error) {
      if (this.ended !== endedBefore) {
        return false;
      }
      const failure = apiFailure(error);
      const sessionOver =
        failure.kind === 'rejected' && failure.status === HttpStatusCode.Unauthorized;
      if (!sessionOver && this.organization() !== organizationId) {
        // Selected meanwhile with a fresh token of its own.
        return true;
      }
      if (
        failure.kind === 'rejected' &&
        failure.status === HttpStatusCode.Forbidden &&
        organizationId !== null
      ) {
        // The user is no longer a member there; the session itself is still valid. The server
        // rejects the organization before it uses up the refresh token, so the cookie still works.
        // TODO(#39): tell this apart from a rejected origin by its error code; until then, that
        // costs one more refresh before the session ends.
        const owner = this.organizationOwner;
        this.setOrganization(null);
        const restored = await this.refreshOnce();
        if (restored && owner === this.userId()) {
          this.lost.set(true);
        }
        return restored;
      }
      if (failure.kind === 'rejected') {
        // The refresh cookie is missing, expired or revoked: the session is over.
        const wasSignedIn = this.token() !== null;
        this.end();
        if (wasSignedIn) {
          // Ended in the background (e.g. by a logout in another tab): leave the signed-in page.
          void this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
        }
      } else if (this.token()) {
        // The cookie may still be valid: keep the session and try again.
        this.scheduleRefresh(
          failure.kind === 'rate-limited'
            ? failure.retryAfterMinutes * 60_000
            : RETRY_AFTER_TRANSIENT_FAILURE_MS,
        );
      }
      return false;
    }
  }

  /**
   * Called once the user has moved on from the notice that the organization was refused. Selecting
   * the replacement does not count: the notice says which one it is.
   */
  acknowledgeOrganizationLost(): void {
    this.lost.set(false);
  }

  private setOrganization(organizationId: string | null) {
    this.organization.set(organizationId);
    this.organizationOwner = organizationId ? this.userId() : null;
    writeOrganization(
      this.storage,
      organizationId ? { user: this.organizationOwner, organizationId } : null,
    );
  }

  private start(accessToken: string, expiresInSeconds: number) {
    this.token.set(accessToken);
    writeHint(this.storage, true);
    this.scheduleRefresh(Math.max(expiresInSeconds * 1000 - REFRESH_AHEAD_MS, 0));
  }

  private scheduleRefresh(delayMs: number) {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => this.refresh(), delayMs);
  }
}

// Read without checking the signature: the backend checks it on every request, and the id only
// keys what this browser remembers for the user.
function subject(token: string | null): string | null {
  try {
    const payload = token!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const sub: unknown = JSON.parse(atob(payload)).sub;
    return typeof sub === 'string' ? sub : null;
  } catch {
    return null;
  }
}

function inTurnWithOtherTabs<T>(task: () => Promise<T>): Promise<T> {
  // Web Locks are missing in old browsers and test environments; the backend tolerates parallel
  // refreshes for a short time anyway (ADR 0011).
  return navigator.locks ? navigator.locks.request(REFRESH_LOCK, task) : task();
}

// Storage can be unavailable (private browsing, blocked site data); then every start refreshes.
function readHint(storage: BrowserStorage): boolean {
  try {
    return storage.local().getItem(SESSION_HINT_KEY) !== null;
  } catch {
    return true;
  }
}

function writeHint(storage: BrowserStorage, hadSession: boolean) {
  try {
    if (hadSession) {
      storage.local().setItem(SESSION_HINT_KEY, '1');
    } else {
      storage.local().removeItem(SESSION_HINT_KEY);
    }
  } catch {
    // Without storage, every start refreshes; see readHint.
  }
}

interface StoredOrganization {
  user: string | null;
  organizationId: string;
}

// Storage can be unavailable (private browsing, blocked site data); then a reload selects anew.
function readOrganization(storage: BrowserStorage): StoredOrganization | null {
  try {
    const stored = JSON.parse(storage.tab().getItem(ORGANIZATION_KEY) ?? 'null') as unknown;
    const candidate = stored as Partial<StoredOrganization> | null;
    return typeof candidate?.organizationId === 'string'
      ? {
          user: typeof candidate.user === 'string' ? candidate.user : null,
          organizationId: candidate.organizationId,
        }
      : null;
  } catch {
    return null;
  }
}

function writeOrganization(storage: BrowserStorage, stored: StoredOrganization | null) {
  try {
    if (stored) {
      storage.tab().setItem(ORGANIZATION_KEY, JSON.stringify(stored));
    } else {
      storage.tab().removeItem(ORGANIZATION_KEY);
    }
  } catch {
    // The selection then lasts until the page is reloaded.
  }
}
