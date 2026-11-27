import { computed, Directive, input } from '@angular/core';
import { FIELD_CLASSES, FIELD_LOOK, UiFieldControl } from './field';

/**
 * Styles a native `<select>` like a `uiInput`; inside a `ui-form-field` it takes the field's id and
 * error state. Native on purpose: keyboard, screen readers and the phone's own picker work without
 * code of ours, and the design has no list a native one cannot show.
 */
@Directive({
  selector: 'select[uiSelect]',
  hostDirectives: [{ directive: UiFieldControl, inputs: ['id'] }],
  host: {
    '[class]': 'sizeClasses()',
    class:
      'cursor-pointer ' +
      // Our own arrow: browsers draw theirs at the edge, ignoring the padding, and each differently.
      'appearance-none bg-(image:--select-arrow) bg-size-[1rem] bg-no-repeat ' +
      // With `multiple` or `size` it is a list box: as tall as its rows, and without an arrow.
      '[&[multiple]]:h-auto [&[multiple]]:bg-none [&[multiple]]:py-2 [&[multiple]]:pr-4 ' +
      '[&[size]]:h-auto [&[size]]:bg-none [&[size]]:py-2 [&[size]]:pr-4 ' +
      // An empty first option ("Choose…") looks like an input's placeholder, not like a choice.
      "has-[option[value='']:checked]:text-muted",
  },
})
export class UiSelect {
  /** `small`: as tall as a small button, as wide as its options, such as in a toolbar. */
  readonly variant = input<'' | 'small'>('', { alias: 'uiSelect' });

  protected readonly sizeClasses = computed(() =>
    this.variant() === 'small'
      ? // As wide as its options, but never wider than the room it has: a long option is cut, not the page widened.
        `h-10 w-auto max-w-full pr-9 pl-3 text-sm font-bold bg-position-[right_0.6rem_center] ${FIELD_LOOK}`
      : `${FIELD_CLASSES} pr-11 bg-position-[right_1rem_center]`,
  );
}
