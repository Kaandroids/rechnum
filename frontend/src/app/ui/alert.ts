import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export type AlertTone = 'danger' | 'info';

const TONES: Record<AlertTone, string> = {
  danger: 'bg-danger-surface text-danger-ink',
  info: 'bg-accent-ring text-accent-strong',
};

/**
 * A message about the page, such as a failed login. Errors interrupt the screen reader (`alert`),
 * information waits until it is idle (`status`).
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
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="7.5" />
      @if (tone() === 'danger') {
        <path d="M10 6v4.5M10 13.5v.5" />
      } @else {
        <path d="M10 9v4.5M10 6.5v.5" />
      }
    </svg>
    <div><ng-content /></div>
  `,
})
export class UiAlert {
  readonly tone = input<AlertTone>('danger');

  protected readonly classes = computed(
    () => `flex gap-3 rounded-lg px-4 py-4 text-sm font-semibold ${TONES[this.tone()]}`,
  );
}
