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
  // With `multiple` or `size` it is a list box: as tall as its rows, not one field high. An empty
  // first option ("Choose…") looks like an input's placeholder, so it does not pass for a choice.
  host: {
    class:
      `${FIELD_CLASSES} cursor-pointer [&[multiple]]:h-auto [&[multiple]]:py-2 [&[size]]:h-auto [&[size]]:py-2 ` +
      "has-[option[value='']:checked]:text-muted",
  },
})
export class UiSelect {}
