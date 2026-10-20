import { computed, Directive, input } from '@angular/core';

export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'text';

const BASE =
  'inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-md px-5 text-base font-bold transition-colors ' +
  'focus-visible:ring-4 focus-visible:ring-accent-ring focus-visible:outline-none ' +
  'disabled:cursor-not-allowed disabled:border-transparent disabled:bg-subtle disabled:text-muted';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-ink text-white hover:bg-night-raised',
  accent: 'bg-accent text-white hover:bg-accent-strong',
  secondary: 'border border-line bg-surface text-ink hover:bg-ground',
  text: 'bg-transparent text-accent hover:text-accent-strong',
};

/**
 * Styles a native `<button>` or `<a>`, so it keeps its own semantics: type, disabled state, form
 * submission, keyboard handling and links.
 */
@Directive({
  selector: 'button[uiButton], a[uiButton]',
  host: { '[class]': 'classes()' },
})
export class UiButton {
  // A bare `uiButton` attribute binds an empty string: the primary button.
  readonly variant = input<ButtonVariant | ''>('primary', { alias: 'uiButton' });

  protected readonly classes = computed(() => `${BASE} ${VARIANTS[this.variant() || 'primary']}`);
}
