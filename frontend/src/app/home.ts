import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Session } from './auth/session';
import { UiAlert, UiButton, UiCard } from './ui';

/** The first page after sign-in, until the organization pages exist. */
@Component({
  selector: 'app-home',
  imports: [RouterLink, UiAlert, UiButton, UiCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="mx-auto flex max-w-7xl items-center justify-between gap-4 p-6">
      <a
        routerLink="/"
        class="flex items-center gap-2.5 font-display text-2xl font-extrabold tracking-tight"
      >
        <span class="flex size-8 items-center justify-center rounded-md bg-ink text-marker">
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="2.25"
            aria-hidden="true"
          >
            <path d="M3 8.5l3 3 7-7" />
          </svg>
        </span>
        rechnum
      </a>
      <button uiButton="secondary" type="button" [disabled]="signingOut()" (click)="logout()" i18n>
        Sign out
      </button>
    </header>
    <main class="mx-auto flex max-w-7xl flex-col gap-6 p-6">
      @if (failed()) {
        <ui-alert class="max-w-xl" i18n>We could not sign you out. Please try again.</ui-alert>
      }
      <ui-card class="max-w-xl">
        <h1 class="font-display text-3xl font-bold tracking-tight" i18n>
          You are <span class="rounded-sm bg-marker px-1">signed in.</span>
        </h1>
      </ui-card>
    </main>
  `,
})
export class Home {
  private readonly session = inject(Session);
  private readonly router = inject(Router);

  protected readonly signingOut = signal(false);
  protected readonly failed = signal(false);

  protected async logout() {
    this.signingOut.set(true);
    this.failed.set(false);
    try {
      await this.session.logout();
      await this.router.navigateByUrl('/login');
    } catch {
      this.failed.set(true);
    } finally {
      this.signingOut.set(false);
    }
  }
}
