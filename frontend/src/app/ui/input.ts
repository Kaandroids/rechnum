import { Directive, inject, input } from '@angular/core';
import { FOCUS_OUTLINE } from './focus';
import { UiFormField } from './form-field';

/**
 * Styles a native `<input>` or `<select>`; inside a `ui-form-field` it takes the field's id and error
 * state. The line-strong border keeps 3:1 on surface and ground but not on subtle, so fields do not
 * sit on subtle areas.
 */
@Directive({
  selector: 'input[uiInput], select[uiInput]',
  host: {
    class:
      'h-12 w-full rounded-md border border-line-strong bg-surface px-4 text-base text-ink placeholder:text-muted ' +
      `focus:border-accent ${FOCUS_OUTLINE} ` +
      // An invalid field keeps its red border while focused, so the outline turns red too (6.6:1).
      'aria-invalid:border-danger aria-invalid:focus:border-danger aria-invalid:focus-visible:outline-danger ' +
      'disabled:cursor-not-allowed disabled:bg-subtle disabled:text-muted',
    '[attr.id]': 'field?.inputId ?? id()',
    '[attr.aria-describedby]': 'field?.describedBy()',
    '[attr.aria-invalid]': 'field?.invalid() || null',
  },
})
export class UiInput {
  protected readonly field = inject(UiFormField, { optional: true });

  // Taken as an input so that the host binding keeps an id set outside a form field.
  readonly id = input<string>();
}
