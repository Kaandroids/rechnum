import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { Account } from '../auth/account';
import { Session } from '../auth/session';
import { Organizations } from '../organization/organizations';
import { Dialog } from '@angular/cdk/dialog';
import { UiAlert, UiButton, UiLogo, UiPagePath, UiSkipLink } from '../ui';
import { FOCUS_OUTLINE } from '../ui/focus';
import { NAVIGATION, visibleGroups } from './navigation';
import { pagePath } from './page-path';
import { SIDEBAR_SHORTCUT } from './shortcut';
import { AccountMenu } from './account-menu';
import { Sidebar } from './sidebar';

const COLLAPSED_KEY = 'rechnum.sidebar-collapsed';

/**
 * Frame of the pages after sign-in: the header and the sidebar on the ground color, the page in a
 * white panel. The pages work in an organization, so they are shown only once one is selected; a
 * user without one creates it first.
 */
@Component({
  selector: 'app-shell',
  imports: [
    AccountMenu,
    RouterLink,
    RouterOutlet,
    Sidebar,
    UiAlert,
    UiButton,
    UiLogo,
    UiPagePath,
    UiSkipLink,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The document scrolls, not the panel, so printing, the back button and find-in-page see the
  // whole page; the header and the sidebar stay in place.
  host: { class: 'flex min-h-dvh flex-col bg-ground text-ink' },
  template: `
    <ui-skip-link target="main" i18n>Skip to content</ui-skip-link>
    <header class="sticky top-0 z-10 flex h-16 shrink-0 items-center gap-3 bg-ground pr-3 pl-5">
      <!--
        As wide as the sidebar below it, so the page path starts where the panel starts:
        pl-5 + w-50 + gap-3 = w-58 and pl-5 + w-10 + gap-3 = w-18 (sidebar.ts).
      -->
      <a
        routerLink="/"
        aria-label="rechnum"
        class="shrink-0 overflow-hidden transition-[width] duration-200 motion-reduce:transition-none"
        [class]="focusOutline"
        [class.w-50]="!collapsed()"
        [class.w-10]="collapsed()"
        ><ui-logo
      /></a>
      @if (organizations.current(); as organization) {
        <!-- The organization switcher takes this place (#174). -->
        <ui-page-path [parts]="path()">
          <span class="truncate font-extrabold">{{ organization.name }}</span>
        </ui-page-path>
      }
      <app-account-menu class="ml-auto max-w-80 shrink-0" (signOut)="logout()" />
    </header>
    <div class="flex flex-1 items-start">
      <app-sidebar
        class="sticky top-16 h-[calc(100dvh-var(--spacing)*16)]"
        [groups]="navigation()"
        [collapsed]="collapsed()"
        (toggled)="toggleSidebar()"
      />
      <div class="mr-2 mb-2 min-w-0 flex-1 self-stretch rounded-lg border border-line bg-surface">
        <main id="main" tabindex="-1" class="flex max-w-270 flex-col gap-6 p-10 outline-none">
          @if (signOutFailed()) {
            <ui-alert class="max-w-xl" i18n>We could not sign you out. Please try again.</ui-alert>
          }
          @if (organizations.current()) {
            <router-outlet />
          } @else if (selectionFailed()) {
            <ui-alert class="max-w-xl" i18n
              >We could not load your organizations. Please try again in a few minutes.</ui-alert
            >
            <div>
              <button uiButton="secondary" type="button" (click)="select()" i18n>Try again</button>
            </div>
          }
        </main>
      </div>
    </div>
  `,
})
export class Shell {
  protected readonly organizations = inject(Organizations);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly dialog = inject(Dialog);

  private signingOut = false;
  protected readonly signOutFailed = signal(false);
  protected readonly selectionFailed = signal(false);
  /** Remembered per browser: people who like the room keep it on every page and visit. */
  protected readonly collapsed = signal(readCollapsed());
  protected readonly path = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => pagePath(this.router.routerState.snapshot.root)),
    ),
    { initialValue: pagePath(this.router.routerState.snapshot.root) },
  );
  protected readonly navigation = computed(() =>
    visibleGroups(NAVIGATION, this.organizations.current()?.permissions ?? []),
  );
  protected readonly focusOutline = FOCUS_OUTLINE;
  private selecting = false;
  private destroyed = false;

  constructor() {
    // Without it the header shows "Account" instead of the email address; the pages still work.
    inject(Account)
      .load()
      .catch(() => undefined);
    // A plain listener rather than a host binding: that would check the whole shell after every key
    // typed on any page.
    const document = inject(DOCUMENT);
    const onKeydown = (event: KeyboardEvent) => this.onKeydown(event);
    document.addEventListener('keydown', onKeydown);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      document.removeEventListener('keydown', onKeydown);
    });
    // Also when the organization goes away, e.g. because the user was removed from it.
    effect(() => {
      if (this.session.authenticated() && !this.organizations.current()) {
        untracked(() => this.select());
      }
    });
  }

  protected toggleSidebar() {
    this.collapsed.update((collapsed) => !collapsed);
    writeCollapsed(this.collapsed());
  }

  private onKeydown(event: KeyboardEvent) {
    // Not for a page that used the keys itself, not while a held key repeats, and not behind a
    // dialog, where the change would go unseen.
    if (
      SIDEBAR_SHORTCUT.matches(event) &&
      !event.defaultPrevented &&
      !event.repeat &&
      this.dialog.openDialogs.length === 0
    ) {
      event.preventDefault();
      this.toggleSidebar();
    }
  }

  protected async select() {
    if (this.selecting) {
      return;
    }
    this.selecting = true;
    this.selectionFailed.set(false);
    try {
      // Not after the user has left, e.g. by signing out while the organizations were loading.
      if (!(await this.organizations.selectAny()) && !this.destroyed) {
        await this.router.navigateByUrl('/organizations/new');
      }
    } catch {
      this.selectionFailed.set(true);
    } finally {
      this.selecting = false;
    }
  }

  protected async logout() {
    if (this.signingOut) {
      return;
    }
    this.signingOut = true;
    this.signOutFailed.set(false);
    try {
      await this.session.logout();
      await this.router.navigateByUrl('/login');
    } catch {
      this.signOutFailed.set(true);
    } finally {
      this.signingOut = false;
    }
  }
}

// Storage can be unavailable (private browsing, blocked site data); then the sidebar starts open.
function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(COLLAPSED_KEY, String(collapsed));
  } catch {
    // The choice then lasts until the page is reloaded.
  }
}
