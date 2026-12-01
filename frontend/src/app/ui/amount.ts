import { ChangeDetectionStrategy, Component, Directive, input } from '@angular/core';

/** An amount's input: a number, right-aligned, with room for the unit shown at its end. */
@Directive({
  selector: 'input[uiAmount]',
  host: {
    class: 'pr-16 text-right tabular-nums',
    inputmode: 'decimal',
    // As long as any amount an invoice has, with its separators.
    maxlength: '20',
  },
})
export class UiAmount {}

/**
 * Around a `uiAmount` input: shows its unit at its end, such as the invoice's currency. Seen only:
 * the form field says it to a screen reader with its label (`heard`).
 */
@Component({
  selector: 'ui-amount',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block' },
  template: `
    <ng-content />
    <span
      aria-hidden="true"
      class="pointer-events-none absolute inset-y-px right-px flex w-12 items-center justify-center rounded-r-md border-l border-line bg-ground text-sm font-bold text-muted"
      >{{ unit() }}</span
    >
  `,
})
export class UiAmountField {
  readonly unit = input.required<string>();
}
