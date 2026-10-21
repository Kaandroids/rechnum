import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/** Frame of the pages before sign-in: the form on the left, what rechnum does on the right. */
@Component({
  selector: 'app-auth-layout',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-h-screen' },
  template: `
    <div class="mx-auto flex min-h-screen max-w-7xl gap-6 p-4 sm:p-6">
      <main class="flex flex-1 flex-col justify-between gap-12 p-4 sm:p-8">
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
              <span class="rounded-sm bg-marker px-1 font-mono">235,60 €</span>
            </div>
            <div class="flex justify-between text-sm">
              <span class="text-muted" i18n>VAT ID</span>
              <span class="rounded-sm bg-marker px-1 font-mono">DE123456789</span>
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
      </aside>
    </div>
  `,
})
export class AuthLayout {}
