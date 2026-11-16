import { Type } from '@angular/core';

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
export const SCREENS: GalleryScreen[] = [];
