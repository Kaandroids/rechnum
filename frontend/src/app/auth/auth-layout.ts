import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { UiLogo, UiMarker } from '../ui';

/** What rechnum does, as a picture: a checked invoice. The right side of the sign-in pages. */
@Component({
  selector: 'app-auth-sample',
  imports: [UiMarker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex w-full max-w-md' },
  template: `
    <div class="flex w-full max-w-md flex-col gap-4">
      <div class="flex -rotate-2 flex-col gap-4 rounded-lg bg-surface p-7 shadow-card">
        <div class="flex items-center justify-between">
          <span class="font-display text-lg font-bold">Beispiel GmbH</span>
          <span class="font-mono text-xs text-muted">RE-2026-0142</span>
        </div>
        <div class="h-px bg-line"></div>
        <div class="flex justify-between text-sm">
          <span class="text-muted" i18n>Net</span><span class="font-mono">1.240,00 €</span>
        </div>
        <div class="flex justify-between text-sm">
          <span class="text-muted" i18n>VAT 19 %</span>
          <mark uiMarker class="font-mono">235,60 €</mark>
        </div>
        <div class="flex justify-between text-sm">
          <span class="text-muted" i18n>VAT ID</span>
          <mark uiMarker class="font-mono">DE123456789</mark>
        </div>
        <div class="h-px bg-line"></div>
        <div class="flex justify-between font-bold">
          <span i18n>Total</span><span class="font-mono">1.475,60 €</span>
        </div>
      </div>
      <div class="ml-8 flex flex-col gap-2 text-sm font-semibold text-white">
        <div class="flex items-center gap-2.5 rounded-lg bg-night-raised px-4 py-3">
          <span class="size-2.5 rounded-full bg-marker"></span>
          <span i18n>VAT amount is correct</span>
        </div>
        <div class="flex items-center gap-2.5 rounded-lg bg-night-raised px-4 py-3">
          <span class="size-2.5 rounded-full bg-marker"></span>
          <span i18n>VAT ID is valid</span>
        </div>
        <div
          class="flex items-center gap-2.5 rounded-lg border border-dashed border-night-raised px-4 py-3"
        >
          <span class="size-2.5 rounded-full border-2 border-marker"></span>
          <span i18n>Checking for duplicates …</span>
        </div>
      </div>
    </div>
  `,
})
export class AuthSample {}

/**
 * Frame of the pages before sign-in: the form on the left, what rechnum does on the right, unless the
 * page puts its own picture there (`authAside`). The right side is decoration: whatever it shows,
 * the left side says as well, and small screens leave it out.
 */
@Component({
  selector: 'app-auth-layout',
  imports: [AuthSample, RouterLink, UiLogo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-h-screen' },
  template: `
    <div class="mx-auto flex min-h-screen max-w-7xl gap-6 p-4 sm:p-6">
      <main class="flex flex-1 flex-col justify-between gap-12 p-4 sm:p-8">
        <a routerLink="/"><ui-logo /></a>

        <div class="w-full max-w-md">
          <ng-content />
        </div>

        <p class="flex gap-5 font-mono text-xs tracking-wider text-muted uppercase">
          <span i18n>Servers in the EU</span><span>GoBD</span><span>DSGVO</span>
        </p>
      </main>

      <aside
        class="hidden flex-1 items-center justify-center rounded-xl bg-night p-12 lg:flex"
        aria-hidden="true"
      >
        <!-- A page can show its own picture here, such as the invitation it is about. -->
        <ng-content select="[authAside]"><app-auth-sample /></ng-content>
      </aside>
    </div>
  `,
})
export class AuthLayout {}
