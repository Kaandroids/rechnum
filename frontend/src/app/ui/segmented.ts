import { ChangeDetectionStrategy, Component, Directive, input } from '@angular/core';
import { FOCUS_OUTLINE_INSET } from './focus';

let nextId = 0;

/**
 * A few buttons of which one is chosen, such as the areas of a list to show, under a visible label.
 * Each is a toggle button (`aria-pressed`), so screen readers say which one is on.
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
      class="flex flex-wrap gap-1 rounded-md bg-subtle p-1"
    >
      <ng-content />
    </div>
  `,
})
export class UiSegmented {
  readonly label = input.required<string>();
  /** For screen readers only, where the choices name themselves, such as the views of a list. */
  readonly hideLabel = input(false);
  protected readonly labelId = `ui-segmented-${nextId++}`;
}

/**
 * One choice of a `ui-segmented`. The chosen one has an ink line around it, not only a lighter
 * fill: a fill alone differs too little from the others (WCAG 1.4.11).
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

  protected classes(): string {
    const base = `h-9 cursor-pointer rounded-sm px-3.5 text-sm font-bold ${FOCUS_OUTLINE_INSET}`;
    return this.pressed()
      ? `${base} bg-surface text-ink ring-2 ring-ink ring-inset`
      : `${base} text-muted hover:text-ink`;
  }
}
