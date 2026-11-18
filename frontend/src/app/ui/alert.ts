import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ICONS } from './icons';
import { Tone, TONE_CLASSES } from './tone';

export type AlertTone = Tone;

// The marks of the dialogs' headers too, so a tone looks the same everywhere.
const MARKS = {
  info: 'info',
  attention: 'warning',
  danger: 'danger',
  success: 'success',
} as const satisfies Record<AlertTone, keyof typeof ICONS>;

/**
 * A message about the page, such as a failed login. Errors interrupt the screen reader (`alert`),
 * everything else waits until it is idle (`status`). Elements marked `data-alert-action`, such as an
 * undo or a close button, follow the text, below it when it would otherwise get too narrow. The icon shape differs per tone, so the meaning
 * does not depend on color: red and green look alike with deuteranopia.
 */
@Component({
  selector: 'ui-alert',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class]': 'classes()',
    '[attr.role]': "tone() === 'danger' ? 'alert' : 'status'",
  },
  template: `
    <svg
      class="mt-px shrink-0"
      width="18"
      height="18"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path [attr.d]="mark()" />
    </svg>
    <!-- At least 12rem wide: on a phone the actions go below rather than squeeze the text. -->
    <div class="min-w-0 flex-1 basis-48"><ng-content /></div>
    <ng-content select="[data-alert-action]" />
  `,
})
export class UiAlert {
  readonly tone = input<AlertTone>('danger');

  protected readonly mark = computed(() => ICONS[MARKS[this.tone()]]);

  protected readonly classes = computed(
    () =>
      'flex gap-3 rounded-lg border p-4 text-sm font-semibold ' +
      // With actions at its end (an undo, a close button), as agreed on the design canvas
      // ("Hinweis A"): icon, text and buttons on one line, the buttons setting its height.
      'has-[[data-alert-action]]:flex-wrap has-[[data-alert-action]]:items-center ' +
      'has-[[data-alert-action]]:py-2 has-[[data-alert-action]]:pr-2 ' +
      TONE_CLASSES[this.tone()],
  );
}
