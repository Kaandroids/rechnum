import { ChangeDetectionStrategy, Component, Directive, inject, input } from '@angular/core';
import { FOCUS_OUTLINE_INSET } from './focus';

let nextId = 0;

/**
 * A few buttons of which one is chosen, such as the views of a list, under a label that may be for
 * screen readers only. Each is a toggle button (`aria-pressed`), so screen readers say which one is
 * on. Compact, to sit in a `ui-filter-bar` (design canvas "Eingang · Suche V2", #317); `small`,
 * framed on the ground, switches what a panel shows, such as the invoice window's values.
 */
@Component({
  selector: 'ui-segmented',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-1.5' },
  template: `
    <span [id]="labelId" class="text-sm font-semibold" [class.sr-only]="hideLabel()">{{
      label()
    }}</span>
    <div
      role="group"
      [attr.aria-labelledby]="labelId"
      class="flex flex-wrap gap-0.5"
      [class]="
        size() === 'small' ? 'self-start rounded-md border border-subtle bg-ground p-0.5' : ''
      "
    >
      <ng-content />
    </div>
  `,
})
export class UiSegmented {
  readonly label = input.required<string>();
  /** For screen readers only, where the choices name themselves, such as the views of a list. */
  readonly hideLabel = input(false);
  readonly size = input<'medium' | 'small'>('medium');
  protected readonly labelId = `ui-segmented-${nextId++}`;
}

/**
 * One choice of a `ui-segmented`. The chosen one is filled in ink with white text, which sets it
 * apart from the others by far more than a lighter fill would (WCAG 1.4.11).
 */
@Directive({
  selector: 'button[uiSegment]',
  host: {
    type: 'button',
    '[attr.aria-pressed]': 'pressed()',
    '[class]': 'classes()',
  },
})
export class UiSegment {
  readonly pressed = input.required<boolean>({ alias: 'uiSegment' });
  private readonly group = inject(UiSegmented, { optional: true });

  protected classes(): string {
    // Small still leaves 32px to tap, over the 24px of WCAG 2.5.8.
    const size = this.group?.size() === 'small' ? 'h-8 px-2.5 text-xs' : 'h-10 px-3 text-sm';
    const base =
      // Inset: the segments sit close, an outline outside would cover the next one.
      `inline-flex ${size} cursor-pointer items-center gap-1.5 rounded-md font-bold ` +
      FOCUS_OUTLINE_INSET;
    return this.pressed()
      ? `${base} bg-ink text-white`
      : `${base} text-muted hover:bg-subtle hover:text-ink`;
  }
}
