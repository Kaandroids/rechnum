import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export type StatusTone = 'neutral' | 'quiet' | 'info' | 'attention' | 'danger' | 'success';

/** The mark's shape carries the meaning with the color: dot = done, ring = open, diamond = check, cross = error. */
export type StatusShape = 'dot' | 'ring' | 'diamond' | 'cross';

const TONES: Record<StatusTone, string> = {
  neutral: 'border-line bg-ground text-ink [&>svg]:text-muted',
  quiet: 'border-line bg-surface text-muted [&>svg]:text-line-strong',
  info: 'border-info-line bg-info-surface text-info-ink [&>svg]:text-info-mark',
  attention:
    'border-attention-line bg-attention-surface text-attention-ink [&>svg]:text-attention-mark',
  danger: 'border-danger-line bg-danger-surface text-danger-ink [&>svg]:text-danger-mark',
  success: 'border-success-line bg-success-surface text-success-ink [&>svg]:text-success-mark',
};

const DEFAULT_SHAPES: Record<StatusTone, StatusShape> = {
  neutral: 'dot',
  quiet: 'ring',
  info: 'dot',
  attention: 'diamond',
  danger: 'cross',
  success: 'dot',
};

/**
 * The state of a record, such as an invoice or an invitation, in one tag family. The label says the
 * state in words, so the tag never relies on color alone.
 */
@Component({
  selector: 'ui-status',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': 'classes()' },
  template: `
    <svg width="10" height="10" viewBox="0 0 10 10" class="shrink-0" aria-hidden="true">
      @switch (resolvedShape()) {
        @case ('ring') {
          <circle cx="5" cy="5" r="3" fill="none" stroke="currentColor" stroke-width="2" />
        }
        @case ('diamond') {
          <path d="M5 1.2L8.8 5 5 8.8 1.2 5z" fill="currentColor" />
        }
        @case ('cross') {
          <path d="M1.8 1.8l6.4 6.4M8.2 1.8L1.8 8.2" stroke="currentColor" stroke-width="2" />
        }
        @default {
          <circle cx="5" cy="5" r="4" fill="currentColor" />
        }
      }
    </svg>
    <ng-content />
  `,
})
export class UiStatus {
  readonly tone = input<StatusTone>('neutral');
  readonly shape = input<StatusShape>();

  protected readonly resolvedShape = computed(() => this.shape() ?? DEFAULT_SHAPES[this.tone()]);
  protected readonly classes = computed(
    () =>
      'inline-flex h-7 items-center gap-2 rounded-full border px-3 text-sm font-bold whitespace-nowrap ' +
      TONES[this.tone()],
  );
}
