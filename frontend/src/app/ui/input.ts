import { Directive } from '@angular/core';
import { FIELD_CLASSES, UiFieldControl } from './field';

/** Styles a native `<input>`; inside a `ui-form-field` it takes the field's id and error state. */
@Directive({
  selector: 'input[uiInput]',
  hostDirectives: [{ directive: UiFieldControl, inputs: ['id'] }],
  host: { class: `${FIELD_CLASSES} placeholder:text-muted` },
})
export class UiInput {}
