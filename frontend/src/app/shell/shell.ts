import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  Injector,
  signal,
  TemplateRef,
  untracked,
  viewChild,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { NavigationEnd, NavigationStart, Router, RouterLink, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { BreakpointObserver } from '@angular/cdk/layout';
import { createGlobalPositionStrategy } from '@angular/cdk/overlay';
import { filter, map } from 'rxjs';
import { Session } from '../auth/session';
import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http';
import { UserOrganization } from '../api';
import { Organizations } from '../organization/organizations';
import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { CLOSE_ICON, UiAlert, UiButton, UiIcon, UiLogo, UiPagePath, UiSkipLink } from '../ui';
import { FOCUS_OUTLINE } from '../ui/focus';
import { NAVIGATION, visibleGroups } from './navigation';
import { pagePath } from './page-path';
import { SIDEBAR_SHORTCUT } from './shortcut';
import { AccountMenu } from './account-menu';
import { OrganizationSwitcher } from './organization-switcher';
import { opensInPlace, Sidebar } from './sidebar';
import { UploadsUnderWay } from '../document/uploads-under-way';

const COLLAPSED_KEY = 'rechnum.sidebar-collapsed';

// Tailwind's lg and xl, which the template uses for the same switches. Below LARGE the sidebar
// moves into a drawer; below WIDE it starts folded to leave the page room.
const LARGE = '(min-width: 64rem)';
const WIDE = '(min-width: 80rem)';

/**
 * Frame of the pages after sign-in: the header and the sidebar on the ground color, the page in a
 * white panel. On small screens a menu button opens the sidebar as a drawer and the panel fills the
 * screen. The pages work in an organization, so they are shown only once one is selected; a
 * user without one creates it first.
 */
@Component({
  selector: 'app-shell',
  imports: [
    AccountMenu,
    OrganizationSwitcher,
    RouterLink,
    RouterOutlet,
    Sidebar,
    UiAlert,
    UiButton,
    UiIcon,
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
    <header
      class="sticky top-0 z-10 flex h-16 shrink-0 items-center gap-3 bg-ground pr-3 pl-3 lg:pl-5"
    >
      <button
        type="button"
        uiButton="icon"
        size="small"
        class="lg:hidden"
        aria-label="Open menu"
        i18n-aria-label
        aria-haspopup="dialog"
        [attr.aria-expanded]="drawerOpen()"
        (click)="openDrawer()"
      >
        <ui-icon path="M2.5 4h11M2.5 8h11M2.5 12h11" />
      </button>
      <!--
        As wide as the sidebar below it, so the page path starts where the panel starts:
        pl-5 + w-50 + gap-3 = w-58 and pl-5 + w-10 + gap-3 = w-18 (sidebar.ts). With the menu button
        instead of the sidebar there is no logo: the drawer shows it.
      -->
      <a
        routerLink="/"
        aria-label="rechnum"
        class="w-10 shrink-0 max-lg:hidden overflow-hidden transition-[width] duration-200 motion-reduce:transition-none"
        [class]="focusOutline"
        [class.lg:w-50]="!collapsed()"
        ><ui-logo
      /></a>
      @if (organizations.current()) {
        <ui-page-path [parts]="path()">
          <app-organization-switcher (picked)="switchTo($event)" />
        </ui-page-path>
      }
      <app-account-menu class="ml-auto max-w-80" [signingOut]="signingOut()" (signOut)="logout()" />
    </header>
    <div class="flex flex-1 items-start">
      <app-sidebar
        class="sticky top-16 h-[calc(100dvh-var(--spacing)*16)] max-lg:hidden"
        [groups]="navigation()"
        [collapsed]="collapsed()"
        (toggled)="toggleSidebar()"
      />
      <div
        class="min-w-0 flex-1 self-stretch border-t border-line bg-surface lg:mr-2 lg:mb-2 lg:rounded-lg lg:border"
      >
        <main
          #main
          id="main"
          tabindex="-1"
          class="flex max-w-270 flex-col gap-6 p-5 outline-none sm:p-8 lg:p-10"
        >
          @if (lostAccess() && organizations.current(); as current) {
            <ui-alert class="max-w-xl" tone="attention" i18n
              >You no longer have access to the organization this tab worked in. You are now working
              in {{ current.name }}.</ui-alert
            >
          }
          @if (switchFailed(); as failure) {
            @if (failure.lostAccess) {
              <ui-alert class="max-w-xl" i18n
                >You no longer have access to {{ failure.name }}.</ui-alert
              >
            } @else {
              <ui-alert class="max-w-xl" i18n
                >We could not switch to {{ failure.name }}. Please try again.</ui-alert
              >
            }
          }
          @if (signOutFailed()) {
            <ui-alert class="max-w-xl" i18n>We could not sign you out. Please try again.</ui-alert>
          }
          <!-- Keyed by the organization, so a switch starts the page anew with the new one's data. -->
          @for (organization of currentOnly(); track organization.id) {
            <router-outlet />
          }
          <!-- Also with an organization, when only a newly created one is known. -->
          @if (selectionFailed()) {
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

    <ng-template #drawer>
      <!-- Every link in it leads somewhere, so the drawer closes and the page shows. -->
      <div class="flex h-full w-72 max-w-[calc(100vw-3rem)] flex-col bg-ground">
        <div class="flex h-16 shrink-0 items-center gap-3 pr-3 pl-5">
          <a
            routerLink="/"
            aria-label="rechnum"
            [class]="focusOutline"
            (click)="closeDrawerOnLink($event)"
            ><ui-logo
          /></a>
          <button
            type="button"
            uiButton="icon"
            size="small"
            class="ml-auto"
            aria-label="Close menu"
            i18n-aria-label
            data-drawer-close
            (click)="drawerRef()?.close()"
          >
            <ui-icon [path]="closeIcon" />
          </button>
        </div>
        <!-- Phones leave it out of the header; here the user still sees and switches it. -->
        <app-organization-switcher
          class="px-3 pt-1 pb-3"
          (picked)="switchTo($event)"
          (linkFollowed)="drawerRef()?.close()"
        />
        <app-sidebar
          class="min-h-0 flex-1"
          [groups]="navigation()"
          [collapsed]="false"
          [foldable]="false"
          (linkFollowed)="drawerRef()?.close()"
        />
      </div>
    </ng-template>
  `,
})
export class Shell {
  protected readonly closeIcon = CLOSE_ICON;
  protected readonly organizations = inject(Organizations);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly dialog = inject(Dialog);
  private readonly uploadsUnderWay = inject(UploadsUnderWay);
  private readonly injector = inject(Injector);
  private readonly drawer = viewChild.required<TemplateRef<unknown>>('drawer');
  private readonly main = viewChild.required<ElementRef<HTMLElement>>('main');
  private readonly breakpoints = inject(BreakpointObserver);
  // The observer answers synchronously first, so these hold the width from the start.
  private readonly large = toSignal(
    this.breakpoints.observe(LARGE).pipe(map((state) => state.matches)),
    { requireSync: true },
  );
  private readonly wide = toSignal(
    this.breakpoints.observe(WIDE).pipe(map((state) => state.matches)),
    { requireSync: true },
  );

  protected readonly signingOut = signal(false);
  protected readonly signOutFailed = signal(false);
  private switching = false;
  /** The organization a switch to failed, until the user moves on. */
  protected readonly switchFailed = signal<{ name: string; lostAccess: boolean } | null>(null);
  /**
   * The organization this tab worked in was refused, e.g. on a reload after a removal. The session
   * may have found out before the shell existed: a reload restores it first.
   */
  protected readonly lostAccess = computed(() => this.session.organizationLost());
  protected readonly selectionFailed = signal(false);
  /** Remembered per browser: people who like the room keep it on every page and visit. */
  private readonly chosenCollapsed = signal(readCollapsed());
  /** Until the user chooses, it follows the width, also when a tablet is turned. */
  protected readonly collapsed = computed(() => this.chosenCollapsed() ?? !this.wide());
  protected readonly drawerRef = signal<DialogRef<unknown> | null>(null);
  protected readonly drawerOpen = computed(() => this.drawerRef() !== null);
  protected readonly path = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => pagePath(this.router.routerState.snapshot.root)),
    ),
    { initialValue: pagePath(this.router.routerState.snapshot.root) },
  );
  protected readonly currentOnly = computed(() => {
    const current = this.organizations.current();
    return current ? [current] : [];
  });
  protected readonly navigation = computed(() =>
    visibleGroups(NAVIGATION, this.organizations.current()?.permissions ?? []),
  );
  protected readonly focusOutline = FOCUS_OUTLINE;
  private selecting = false;
  private destroyed = false;

  constructor() {
    // A plain listener rather than a host binding: that would check the whole shell after every key
    // typed on any page.
    const document = inject(DOCUMENT);
    const onKeydown = (event: KeyboardEvent) => this.onKeydown(event);
    document.addEventListener('keydown', onKeydown);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      document.removeEventListener('keydown', onKeydown);
      // The drawer lives in the overlay container, outside the shell, e.g. when the session ends
      // while it is open and the login page comes.
      this.drawerRef()?.close();
    });
    // Grown past the drawer, e.g. by turning a tablet: the sidebar shows the same links. The menu
    // button the CDK would return focus to is hidden then, so focus goes to the page instead.
    effect(() => {
      if (this.large()) {
        untracked(() => this.closeDrawerTo(this.main()));
      }
    });
    // The page was rebuilt in another organization, which may have taken focus with it: start
    // again at the top of the page, where the notice says what happened.
    effect(() => {
      if (this.lostAccess() && this.organizations.current()) {
        afterNextRender(() => this.main().nativeElement.focus(), { injector: this.injector });
      }
    });
    // Until the user moves on; the navigation that showed the shell started before it existed.
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationStart),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.session.acknowledgeOrganizationLost());
    // A failed switch is old news on the next page.
    effect(() => {
      this.path();
      untracked(() => this.switchFailed.set(null));
    });
    // Also when the organization goes away, e.g. because the user was removed from it, and when
    // only a new one is known, so the switcher lists them all.
    effect(() => {
      if (
        this.session.authenticated() &&
        (!this.organizations.current() || !this.organizations.loaded())
      ) {
        untracked(() => this.select());
      }
    });
    // Dialogs live outside the shell too: once the session ends, nothing of it stays on screen,
    // such as a file name in an open question, and no answer to one is applied.
    effect(() => {
      if (!this.session.authenticated()) {
        untracked(() => this.dialog.closeAll());
      }
    });
  }

  protected toggleSidebar() {
    this.chosenCollapsed.set(!this.collapsed());
    writeCollapsed(this.collapsed());
  }

  protected openDrawer() {
    if (this.drawerRef()) {
      return;
    }
    // Modal like a dialog: the CDK traps focus, closes on Esc, on a click outside and on the back
    // button, and returns focus to the menu button.
    const ref = this.dialog.open(this.drawer(), {
      ariaLabel: $localize`Menu`,
      ariaModal: true,
      // On the close button rather than the logo, which would lead away from the page.
      autoFocus: '[data-drawer-close]',
      restoreFocus: true,
      backdropClass: 'bg-ink/45',
      positionStrategy: createGlobalPositionStrategy(this.injector).left('0').top('0'),
      height: '100%',
      maxWidth: 'none',
    });
    this.drawerRef.set(ref);
    ref.closed.subscribe(() => this.drawerRef.set(null));
  }

  private closeDrawerTo(main: ElementRef<HTMLElement>) {
    const ref = this.drawerRef();
    if (ref) {
      ref.close();
      main.nativeElement.focus();
    }
  }

  protected closeDrawerOnLink(event: MouseEvent) {
    if (opensInPlace(event)) {
      this.drawerRef()?.close();
    }
  }

  private onKeydown(event: KeyboardEvent) {
    // Not for a page that used the keys itself, not while a held key repeats, and not behind a
    // dialog or below the drawer breakpoint, where the change would go unseen.
    if (
      SIDEBAR_SHORTCUT.matches(event) &&
      this.large() &&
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

  protected async switchTo(organization: UserOrganization) {
    // A second pick does not overtake the first; the card stays enabled, so focus can return to it.
    if (this.switching) {
      return;
    }
    // The page starts anew in the other organization: files still to upload would be dropped.
    // Without any, the switch starts at once, not a turn later.
    const mayLeave = this.uploadsUnderWay.mayLeave(organization.name);
    if (mayLeave !== true) {
      const current = this.session.organizationId();
      const goOn = await mayLeave;
      // The answer counts only for the organization it was asked in, not after another switch
      // meanwhile. A sign-out closes the question unanswered (Session.end).
      if (!goOn || this.switching || this.session.organizationId() !== current) {
        return;
      }
    }
    this.switching = true;
    this.switchFailed.set(null);
    this.session.acknowledgeOrganizationLost();
    try {
      await this.organizations.select(organization);
    } catch (error) {
      const lostAccess =
        error instanceof HttpErrorResponse && error.status === HttpStatusCode.Forbidden;
      this.switchFailed.set({ name: organization.name, lostAccess });
      if (lostAccess) {
        // Removed meanwhile: the list no longer offers it.
        await this.select();
      }
    } finally {
      this.switching = false;
      // Also after a failure: the alert shows on the page, not behind the drawer.
      this.drawerRef()?.close();
    }
  }

  protected async logout() {
    this.signingOut.set(true);
    this.signOutFailed.set(false);
    try {
      await this.session.logout();
      this.organizations.forgetRecent();
      await this.router.navigateByUrl('/login');
    } catch {
      this.signOutFailed.set(true);
    } finally {
      this.signingOut.set(false);
    }
  }
}

// Null before the user chose, and when storage is unavailable (private browsing, blocked site
// data); then the screen width decides.
function readCollapsed(): boolean | null {
  try {
    const stored = localStorage.getItem(COLLAPSED_KEY);
    return stored === null ? null : stored === 'true';
  } catch {
    return null;
  }
}

function writeCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(COLLAPSED_KEY, String(collapsed));
  } catch {
    // The choice then lasts until the page is reloaded.
  }
}
