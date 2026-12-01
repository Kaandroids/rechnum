import { computed, Directive, input } from '@angular/core';
import { FOCUS_OUTLINE } from './focus';

/**
 * `danger-secondary`: a dangerous action beside others in a list, such as deleting for good next to
 * restoring, which opens a dialog that asks first. `icon`: a square button with only an icon, such as
 * the menu button; it needs an aria-label. `on-success`: an action inside a success notice, such as
 * an undo; `on-success-icon` its icon button, such as closing it. `add`: one more of a list, such as
 * another VAT rate: dashed and as wide as the list, as an empty place for it.
 */
export type ButtonVariant =
  | 'primary'
  | 'accent'
  | 'secondary'
  | 'text'
  | 'danger'
  | 'danger-secondary'
  | 'danger-text'
  | 'on-success'
  | 'on-success-icon'
  | 'icon'
  | 'add';
/** `stacked`: a small line above the action, such as what holds an invoice above "Mark as checked". */
export type ButtonSize = 'default' | 'small' | 'stacked';

const BASE =
  `inline-flex cursor-pointer items-center justify-center font-bold transition-colors ${FOCUS_OUTLINE} ` +
  'disabled:cursor-not-allowed disabled:border-transparent disabled:bg-subtle disabled:text-muted ' +
  // The same look for a button that must keep focus while it waits, e.g. after a click on it.
  'aria-disabled:cursor-not-allowed aria-disabled:border-transparent aria-disabled:bg-subtle aria-disabled:text-muted';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-ink text-white hover:bg-night-raised',
  accent: 'bg-accent text-white hover:bg-accent-strong',
  secondary: 'border border-line-strong bg-surface text-ink hover:bg-ground',
  text: 'bg-transparent text-accent hover:text-accent-strong',
  danger: 'bg-danger text-white hover:bg-danger-ink',
  'danger-secondary': 'border border-danger bg-surface text-danger hover:bg-danger-surface',
  'danger-text': 'bg-transparent text-danger hover:text-danger-ink',
  'on-success': 'border border-success-mark bg-surface text-success-ink hover:bg-success-surface',
  'on-success-icon': 'shrink-0 bg-transparent text-success-ink hover:bg-success-line',
  icon: 'shrink-0 bg-transparent text-muted hover:bg-subtle hover:text-ink',
  add: 'w-full shrink-0 border border-dashed border-line-strong bg-transparent text-muted hover:bg-ground hover:text-ink',
};

const SIZES: Record<
  ButtonSize,
  { height: string; padding: string; textPadding: string; square: string }
> = {
  default: {
    height: 'h-12 gap-2 text-base',
    padding: 'px-5',
    textPadding: 'px-3',
    square: 'size-12',
  },
  small: {
    height: 'h-10 gap-2 text-sm',
    padding: 'px-3.5',
    textPadding: 'px-2',
    square: 'size-10',
  },
  // Two lines close together, without the gap of a line's items between them.
  stacked: {
    height: 'min-h-11 flex-col py-1 text-sm leading-tight',
    padding: 'px-4',
    textPadding: 'px-2',
    square: 'size-11',
  },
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
    if (variant === 'icon' || variant === 'on-success-icon') {
      return `${BASE} rounded-md ${size.square} ${VARIANTS.icon}`;
    }
    // One more of a list, as an empty place for it: dashed, without a ground of its own.
    if (variant === 'add') {
      return `${BASE} rounded-md h-10 px-5 text-sm ${VARIANTS.add}`;
    }
    const textOnly = variant === 'text' || variant === 'danger-text';
    return `${BASE} rounded-md ${size.height} ${textOnly ? size.textPadding : size.padding} ${VARIANTS[variant]}`;
  });
}
