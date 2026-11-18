import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { IconName, ICONS } from './icons';

/**
 * A 16×16 outline icon from the app's list (`ICONS`), named, in the text color. Decorative: the element around it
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
      <path [attr.d]="d()" />
    </svg>
  `,
})
export class UiIcon {
  readonly name = input.required<IconName>();
  readonly size = input(18);

  protected readonly d = computed(() => ICONS[this.name()]);
}
