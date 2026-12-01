import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';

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
    <div
      [attr.role]="heading() ? 'heading' : null"
      [attr.aria-level]="heading() || null"
      [class]="
        heading()
          ? 'flex gap-1 font-mono text-sm tracking-wider text-muted uppercase'
          : 'flex gap-1 text-sm font-semibold'
      "
    >
      <label [for]="inputId"
        >{{ label() }}<span class="sr-only">{{ heard() ? ', ' + heard() : '' }}</span></label
      >
      @if (required()) {
        <span aria-hidden="true">*</span>
      }
    </div>
    <ng-content />
    <!-- Actions such as "show password" come after the input, so Tab reaches the input first. -->
    <div class="flex items-baseline justify-between gap-4 empty:hidden [&>[uifieldaction]]:ml-auto">
      @if (shownError()) {
        <span [id]="errorId" class="text-sm font-semibold text-danger">{{ shownError() }}</span>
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
  /**
   * Shows the label as a section's heading of this level, for a field that stands for a part of a
   * form by itself; a heading to a screen reader too.
   */
  readonly heading = input<2 | 3 | 4 | 5 | 6>();
  /**
   * Said after the label to a screen reader only, for what the field shows beside its input instead,
   * such as an amount's currency.
   */
  readonly heard = input<string>();
  /** Marks the label of a field that must be filled; the input sets aria-required itself. */
  readonly required = input(false);

  readonly inputId = `ui-field-${nextId++}`;
  protected readonly errorId = `${this.inputId}-error`;
  protected readonly hintId = `${this.inputId}-hint`;

  /**
   * What the control inside finds wrong with what was typed, such as a day that does not exist; the
   * form's own error comes first.
   */
  readonly controlError = signal<string | null>(null);
  protected readonly shownError = computed(() => this.error() || this.controlError());

  readonly invalid = computed(() => !!this.shownError());
  readonly describedBy = computed(() =>
    this.shownError() ? this.errorId : this.hint() ? this.hintId : null,
  );
}
