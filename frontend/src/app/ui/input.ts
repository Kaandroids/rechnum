import { Directive, inject, input } from '@angular/core';
import { UiFormField } from './form-field';

/** Styles a native `<input>`; inside a `ui-form-field` it takes the field's id and error state. */
@Directive({
  selector: 'input[uiInput]',
  host: {
    class:
      'h-12 w-full rounded-md border border-line bg-surface px-4 text-base text-ink placeholder:text-muted ' +
      'focus:border-accent focus:ring-4 focus:ring-accent-ring focus:outline-none ' +
      'aria-invalid:border-danger aria-invalid:focus:ring-danger-surface ' +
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
