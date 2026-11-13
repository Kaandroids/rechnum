import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export type AlertTone = 'info' | 'attention' | 'danger' | 'success';

// Each tone uses its four roles: surface as fill, line as border, mark for the icon, ink for the text.
const TONES: Record<AlertTone, string> = {
  info: 'border-info-line bg-info-surface text-info-ink [&>svg]:text-info-mark',
  attention:
    'border-attention-line bg-attention-surface text-attention-ink [&>svg]:text-attention-mark',
  danger: 'border-danger-line bg-danger-surface text-danger-ink [&>svg]:text-danger-mark',
  success: 'border-success-line bg-success-surface text-success-ink [&>svg]:text-success-mark',
};

/**
 * A message about the page, such as a failed login. Errors interrupt the screen reader (`alert`),
 * everything else waits until it is idle (`status`). The icon shape differs per tone, so the meaning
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
      aria-hidden="true"
    >
      @switch (tone()) {
        @case ('attention') {
          <path d="M8 1.8l6.6 11.7H1.4z" />
          <path d="M8 6.2v3.3M8 11.4v.4" />
        }
        @case ('danger') {
          <circle cx="8" cy="8" r="6.5" />
          <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" />
        }
        @case ('success') {
          <circle cx="8" cy="8" r="6.5" />
          <path d="M5 8.3l2 2 4-4.3" />
        }
        @default {
          <circle cx="8" cy="8" r="6.5" />
          <path d="M8 7.5v4M8 4.5V5" />
        }
      }
    </svg>
    <div><ng-content /></div>
  `,
})
export class UiAlert {
  readonly tone = input<AlertTone>('danger');

  protected readonly classes = computed(
    () => `flex gap-3 rounded-lg border p-4 text-sm font-semibold ${TONES[this.tone()]}`,
  );
}
