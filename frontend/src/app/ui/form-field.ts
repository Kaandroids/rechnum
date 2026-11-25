import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

let nextId = 0;

/**
 * Label, hint and error around one `uiInput` or `uiSelect`. The field links them to it (`for`,
 * `aria-describedby`, `aria-invalid`), so screen readers announce the label and the error with it.
 */
@Component({
  selector: 'ui-form-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2' },
  template: `
    <!-- The mark of a needed field is seen, beside the label; its input says required to a screen
         reader. -->
    <div class="flex gap-1 text-sm font-semibold">
      <label [for]="inputId">{{ label() }}</label>
      @if (required()) {
        <span aria-hidden="true">*</span>
      }
    </div>
    <ng-content />
    <!-- Actions such as "show password" come after the input, so Tab reaches the input first. -->
    <div class="flex items-baseline justify-between gap-4 empty:hidden [&>[uifieldaction]]:ml-auto">
      @if (error()) {
        <span [id]="errorId" class="text-sm font-semibold text-danger">{{ error() }}</span>
      } @else if (hint()) {
        <span [id]="hintId" class="text-sm text-muted">{{ hint() }}</span>
      }
      <ng-content select="[uiFieldAction]" />
    </div>
  `,
})
export class UiFormField {
  readonly label = input.required<string>();
  readonly hint = input<string>();
  readonly error = input<string | null>();
  /** Marks the label of a field that must be filled; the input sets aria-required itself. */
  readonly required = input(false);

  readonly inputId = `ui-field-${nextId++}`;
  protected readonly errorId = `${this.inputId}-error`;
  protected readonly hintId = `${this.inputId}-hint`;

  readonly invalid = computed(() => !!this.error());
  readonly describedBy = computed(() =>
    this.error() ? this.errorId : this.hint() ? this.hintId : null,
  );
}
