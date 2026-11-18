import { Directive, inject, input } from '@angular/core';
import { FOCUS_OUTLINE_FIELD } from './focus';
import { UiFormField } from './form-field';

/**
 * The look of every field, `uiInput` and `uiSelect` alike. Its line-strong border must not sit on
 * subtle areas (see the token in styles.css). Internal to ui/, like focus.ts: features use the
 * field directives, not the classes.
 */
export const FIELD_LOOK =
  'rounded-md border border-line-strong bg-surface text-ink ' +
  `focus:border-accent ${FOCUS_OUTLINE_FIELD} ` +
  // An invalid field keeps its red border while focused, so the outline turns red too (6:1 or more).
  'aria-invalid:border-danger aria-invalid:focus:border-danger aria-invalid:focus-visible:outline-danger ' +
  'disabled:cursor-not-allowed disabled:border-line disabled:bg-subtle disabled:text-muted';

/** A field's size in a form: full width, as tall as a default button. */
export const FIELD_CLASSES = `h-12 w-full px-4 text-base ${FIELD_LOOK}`;

/**
 * Inside a `ui-form-field`, takes the field's id and error state, so the label, hint and error are
 * linked to the control. Shared by the field directives through `hostDirectives`.
 */
@Directive({
  host: {
    '[attr.id]': 'field?.inputId ?? id()',
    '[attr.aria-describedby]': 'field?.describedBy()',
    '[attr.aria-invalid]': 'field?.invalid() || null',
  },
})
export class UiFieldControl {
  protected readonly field = inject(UiFormField, { optional: true });

  // Taken as an input so that the host binding keeps an id set outside a form field.
  readonly id = input<string>();
}
