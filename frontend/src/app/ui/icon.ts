import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** A cross: closes a window, a notice or the menu. */
export const CLOSE_ICON = 'M4 4l8 8M12 4l-8 8';

/**
 * A 16×16 outline icon drawn from path data, in the text color. Decorative: the element around it
 * carries the name.
 */
@Component({
  selector: 'ui-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex shrink-0', 'aria-hidden': 'true' },
  template: `
    <svg
      [attr.width]="size()"
      [attr.height]="size()"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path [attr.d]="path()" />
    </svg>
  `,
})
export class UiIcon {
  readonly path = input.required<string>();
  readonly size = input(18);
}
