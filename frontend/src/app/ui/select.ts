import { Directive } from '@angular/core';
import { FIELD_CLASSES, UiFieldControl } from './field';

/**
 * Styles a native `<select>` like a `uiInput`; inside a `ui-form-field` it takes the field's id and
 * error state. Native on purpose: keyboard, screen readers and the phone's own picker work without
 * code of ours, and the design has no list a native one cannot show.
 */
@Directive({
  selector: 'select[uiSelect]',
  hostDirectives: [{ directive: UiFieldControl, inputs: ['id'] }],
  host: { class: `${FIELD_CLASSES} cursor-pointer` },
})
export class UiSelect {}
