import { Directive, inject, input } from '@angular/core';
import { UiFormField } from './form-field';
import { FIELD_CLASSES } from './input';

/**
 * Styles a native `<select>` like a `uiInput`; inside a `ui-form-field` it takes the field's id and
 * error state. Native on purpose: keyboard, screen readers and the phone's own picker work without
 * code of ours, and the design has no list a native one cannot show.
 */
@Directive({
  selector: 'select[uiSelect]',
  host: {
    class: `${FIELD_CLASSES} cursor-pointer`,
    '[attr.id]': 'field?.inputId ?? id()',
    '[attr.aria-describedby]': 'field?.describedBy()',
    '[attr.aria-invalid]': 'field?.invalid() || null',
  },
})
export class UiSelect {
  protected readonly field = inject(UiFormField, { optional: true });

  // Taken as an input so that the host binding keeps an id set outside a form field.
  readonly id = input<string>();
}
