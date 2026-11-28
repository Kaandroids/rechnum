import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Tone, TONE_CLASSES } from './tone';

export type TagTone = Tone | 'neutral' | 'quiet';

const TAG_TONES: Record<TagTone, string> = {
  ...TONE_CLASSES,
  neutral: 'border-line bg-ground text-ink',
  quiet: 'border-subtle bg-surface text-muted',
};

/**
 * A word that sorts something, such as an account's category, in a tone of its own. Unlike `ui-status` it has no mark:
 * it says what a thing is, not how it stands. Its colour is a hint only; the word always says it.
 */
@Component({
  selector: 'ui-tag',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'inline-flex rounded-full border px-2.5 py-0.5 text-xs font-bold',
    '[class]': 'toneClasses()',
  },
  template: `<ng-content />`,
})
export class UiTag {
  readonly tone = input<TagTone>('neutral');
  protected readonly toneClasses = computed(() => TAG_TONES[this.tone()]);
}
