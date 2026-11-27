import { Directive } from '@angular/core';
import { FIELD_LOOK, UiFieldControl } from './field';

/**
 * Styles a native `<textarea>` as `uiInput` styles an input, for texts of several lines such as an account's
 * description; inside a `ui-form-field` it takes the field's id and error state. People may make it taller.
 */
@Directive({
  selector: 'textarea[uiTextarea]',
  hostDirectives: [{ directive: UiFieldControl, inputs: ['id'] }],
  host: {
    class: `min-h-24 w-full resize-y px-4 py-3 text-base leading-normal ${FIELD_LOOK} placeholder:text-muted`,
  },
})
export class UiTextarea {}
