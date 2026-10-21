import { computed, Directive, input } from '@angular/core';

export type HeadingSize = 'page' | 'section';

const SIZES: Record<HeadingSize, string> = {
  page: 'text-4xl',
  section: 'text-3xl',
};

/** Styles a native heading in the display font; the page keeps the heading level. */
@Directive({
  selector: 'h1[uiHeading], h2[uiHeading], h3[uiHeading]',
  host: { '[class]': 'classes()' },
})
export class UiHeading {
  // A bare `uiHeading` attribute binds an empty string: the page heading.
  readonly size = input<HeadingSize | ''>('page', { alias: 'uiHeading' });

  protected readonly classes = computed(
    () => `font-display leading-tight font-bold tracking-tight ${SIZES[this.size() || 'page']}`,
  );
}
