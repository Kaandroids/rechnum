import { Type } from '@angular/core';
import { InboxView } from '../documents/inbox-view';
import { INBOX_STATES } from '../documents/inbox.states';

/** One state of a screen, drawn by the screen's real view (ADR 0029). */
export interface GalleryState {
  key: string;
  label: string;
  state: unknown;
}

/** A screen in the gallery: its view, which takes a `state` input, and the states to draw it in. */
export interface GalleryScreen {
  key: string;
  label: string;
  view: Type<unknown>;
  states: GalleryState[];
}

/** Every screen in the gallery; a new screen adds itself here with its states. */
export const SCREENS: GalleryScreen[] = [
  {
    key: 'inbox',
    label: 'Inbox (#266)',
    view: InboxView,
    states: [
      { key: 'filled', label: 'Filled', state: INBOX_STATES.filled },
      { key: 'attention', label: 'Needs attention', state: INBOX_STATES.attention },
      { key: 'trash', label: 'Trash', state: INBOX_STATES.trash },
      { key: 'empty', label: 'Empty', state: INBOX_STATES.empty },
      {
        key: 'empty-attention',
        label: 'Nothing needs attention',
        state: INBOX_STATES.emptyAttention,
      },
      { key: 'loading', label: 'Loading', state: INBOX_STATES.loading },
      { key: 'failed', label: 'Failed', state: INBOX_STATES.failed },
      { key: 'long-texts', label: 'Long texts', state: INBOX_STATES.longTexts },
      { key: 'read-only', label: 'Read-only (viewer)', state: INBOX_STATES.readOnly },
    ],
  },
];
