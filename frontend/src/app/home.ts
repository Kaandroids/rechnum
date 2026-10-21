import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Session } from './auth/session';
import { UiAlert, UiButton, UiCard, UiHeading, UiLogo, UiMarker } from './ui';

/** The first page after sign-in, until the organization pages exist. */
@Component({
  selector: 'app-home',
  imports: [RouterLink, UiAlert, UiButton, UiCard, UiHeading, UiLogo, UiMarker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="mx-auto flex max-w-7xl items-center justify-between gap-4 p-6">
      <a routerLink="/"><ui-logo /></a>
      <button uiButton="secondary" type="button" [disabled]="signingOut()" (click)="logout()" i18n>
        Sign out
      </button>
    </header>
    <main class="mx-auto flex max-w-7xl flex-col gap-6 p-6">
      @if (failed()) {
        <ui-alert class="max-w-xl" i18n>We could not sign you out. Please try again.</ui-alert>
      }
      <ui-card class="max-w-xl">
        <h1 uiHeading="section" i18n>You are <mark uiMarker>signed in.</mark></h1>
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
