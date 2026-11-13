import { computed, Directive, input } from '@angular/core';
import { FOCUS_OUTLINE } from './focus';

export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'text' | 'danger' | 'danger-text';
export type ButtonSize = 'default' | 'small';

const BASE =
  `inline-flex cursor-pointer items-center justify-center gap-2 rounded-md font-bold transition-colors ${FOCUS_OUTLINE} ` +
  'disabled:cursor-not-allowed disabled:border-transparent disabled:bg-subtle disabled:text-muted';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-ink text-white hover:bg-night-raised',
  accent: 'bg-accent text-white hover:bg-accent-strong',
  secondary: 'border border-line-strong bg-surface text-ink hover:bg-ground',
  text: 'bg-transparent text-accent hover:text-accent-strong',
  danger: 'bg-danger text-white hover:bg-danger-ink',
  'danger-text': 'bg-transparent text-danger hover:text-danger-ink',
};

const SIZES: Record<ButtonSize, { height: string; padding: string; textPadding: string }> = {
  default: { height: 'h-12 text-base', padding: 'px-5', textPadding: 'px-3' },
  small: { height: 'h-10 text-sm', padding: 'px-3.5', textPadding: 'px-2' },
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
  // Templates are not type-checked strictly, so a bare or mistyped size falls back to the default.
  readonly size = input<ButtonSize | ''>('default');

  protected readonly classes = computed(() => {
    const variant = this.variant() || 'primary';
    const size = SIZES[this.size() || 'default'] ?? SIZES.default;
    const textOnly = variant === 'text' || variant === 'danger-text';
    return `${BASE} ${size.height} ${textOnly ? size.textPadding : size.padding} ${VARIANTS[variant]}`;
  });
}
