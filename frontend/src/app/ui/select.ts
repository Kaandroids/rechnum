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
  host: {
    class:
      `${FIELD_CLASSES} cursor-pointer ` +
      // Our own arrow: browsers draw theirs at the edge, ignoring the padding, and each differently.
      'appearance-none bg-(image:--select-arrow) bg-size-[1rem] bg-position-[right_1rem_center] bg-no-repeat pr-11 ' +
      // With `multiple` or `size` it is a list box: as tall as its rows, and without an arrow.
      '[&[multiple]]:h-auto [&[multiple]]:bg-none [&[multiple]]:py-2 [&[multiple]]:pr-4 ' +
      '[&[size]]:h-auto [&[size]]:bg-none [&[size]]:py-2 [&[size]]:pr-4 ' +
      // An empty first option ("Choose…") looks like an input's placeholder, not like a choice.
      "has-[option[value='']:checked]:text-muted",
  },
})
export class UiSelect {}
