import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { Session } from '../auth/session';
import { Organizations } from '../organization/organizations';
import { UiAlert, UiButton, UiLogo } from '../ui';

/**
 * Frame of the pages after sign-in. They work in an organization, so they are shown only once one
 * is selected; a user without one creates it first.
 */
@Component({
  selector: 'app-shell',
  imports: [RouterLink, RouterOutlet, UiAlert, UiButton, UiLogo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="mx-auto flex max-w-7xl items-center justify-between gap-4 p-6">
      <div class="flex items-center gap-6">
        <a routerLink="/"><ui-logo /></a>
        @if (organizations.current(); as organization) {
          <span class="font-semibold">{{ organization.name }}</span>
        }
      </div>
      <button uiButton="secondary" type="button" [disabled]="signingOut()" (click)="logout()" i18n>
        Sign out
      </button>
    </header>
    <main class="mx-auto flex max-w-7xl flex-col gap-6 p-6">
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
  `,
})
export class Shell {
  protected readonly organizations = inject(Organizations);
  private readonly session = inject(Session);
  private readonly router = inject(Router);

  protected readonly signingOut = signal(false);
  protected readonly signOutFailed = signal(false);
  protected readonly selectionFailed = signal(false);
  private selecting = false;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    // Also when the organization goes away, e.g. because the user was removed from it.
    effect(() => {
      if (this.session.authenticated() && !this.organizations.current()) {
        untracked(() => this.select());
      }
    });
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
    this.signingOut.set(true);
    this.signOutFailed.set(false);
    try {
      await this.session.logout();
      await this.router.navigateByUrl('/login');
    } catch {
      this.signOutFailed.set(true);
    } finally {
      this.signingOut.set(false);
    }
  }
}
