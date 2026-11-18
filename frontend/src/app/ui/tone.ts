import type { IconName } from './icons';

export type Tone = 'info' | 'attention' | 'danger' | 'success';

/** The mark of each tone, in alerts and dialog headers alike: each its own shape, not only color. */
export const TONE_ICONS: Record<Tone, IconName> = {
  info: 'info',
  attention: 'warning',
  danger: 'danger',
  success: 'success',
};

/**
 * The four roles of a tone, shared by alerts and status tags: surface as fill, line as border, mark
 * for the icon, ink for the text.
 */
export const TONE_CLASSES: Record<Tone, string> = {
  info: 'border-info-line bg-info-surface text-info-ink [&>svg]:text-info-mark',
  attention:
    'border-attention-line bg-attention-surface text-attention-ink [&>svg]:text-attention-mark',
  danger: 'border-danger-line bg-danger-surface text-danger-ink [&>svg]:text-danger-mark',
  success: 'border-success-line bg-success-surface text-success-ink [&>svg]:text-success-mark',
};
