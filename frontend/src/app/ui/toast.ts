import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';

/** How long a note stays: long enough to read a sentence, short enough not to stand in the way. */
const SHOWN_MS = 3000;

/**
 * A short note at the bottom of what it is placed in, gone after a few seconds (design canvas
 * version 119, "Rechnung"). Its live region stays in the page, so every note is read out, the
 * first one too. Placed last in what it belongs to; the note never takes a click.
 */
@Component({
  selector: 'ui-toast',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'status',
    // Sticky at the bottom of what scrolls, with no height of its own: it stays in view however
    // far the member has scrolled, and the note rises from it.
    class: 'pointer-events-none sticky bottom-0 z-20 flex h-0 items-end justify-center px-4',
  },
  template: `
    <!-- A new element for every note, so a note said again is read out again. -->
    @for (note of notes(); track note.id) {
      <p
        class="mb-6 max-w-full rounded-md bg-ink px-4 py-3 text-sm font-semibold text-white shadow-card"
      >
        {{ note.text }}
      </p>
    }
  `,
})
export class UiToast {
  protected readonly notes = signal<{ id: number; text: string }[]>([]);
  private said = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  say(text: string): void {
    clearTimeout(this.timer);
    this.notes.set([{ id: ++this.said, text }]);
    this.timer = setTimeout(() => this.notes.set([]), SHOWN_MS);
  }
}
