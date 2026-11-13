import { Directive, inject, input } from '@angular/core';
import { FOCUS_OUTLINE_FIELD } from './focus';
import { UiFormField } from './form-field';

/**
 * The look of every field, `uiInput` and `uiSelect` alike. Its line-strong border must not sit on
 * subtle areas (see the token in styles.css).
 */
export const FIELD_CLASSES =
  'h-12 w-full rounded-md border border-line-strong bg-surface px-4 text-base text-ink ' +
  `focus:border-accent ${FOCUS_OUTLINE_FIELD} ` +
  // An invalid field keeps its red border while focused, so the outline turns red too (6:1 or more).
  'aria-invalid:border-danger aria-invalid:focus:border-danger aria-invalid:focus-visible:outline-danger ' +
  'disabled:cursor-not-allowed disabled:border-line disabled:bg-subtle disabled:text-muted';

/** Styles a native `<input>`; inside a `ui-form-field` it takes the field's id and error state. */
@Directive({
  selector: 'input[uiInput]',
  host: {
    class: `${FIELD_CLASSES} placeholder:text-muted`,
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
