import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';

/** How long a note stays: long enough to read a sentence, short enough not to stand in the way. */
const SHOWN_MS = 3000;

/**
 * A short note at the bottom of what it is placed in, gone after a few seconds (design canvas
 * version 119, "Rechnung"). Its live region stays in the page, so every note is read out, the
 * first one too. The parent is positioned; the note never takes a click.
 */
@Component({
  selector: 'ui-toast',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'status',
    class: 'pointer-events-none absolute inset-x-0 bottom-6 z-20 flex justify-center px-4',
  },
  template: `
    @if (text(); as text) {
      <p
        class="max-w-full rounded-md bg-ink px-4 py-3 text-sm font-semibold text-white shadow-card"
      >
        {{ text }}
      </p>
    }
  `,
})
export class UiToast {
  protected readonly text = signal<string | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  say(text: string): void {
    clearTimeout(this.timer);
    this.text.set(text);
    this.timer = setTimeout(() => this.text.set(null), SHOWN_MS);
  }
}
