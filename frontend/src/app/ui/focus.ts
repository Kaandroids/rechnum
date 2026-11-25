import { afterNextRender, Injector } from '@angular/core';

/**
 * The focus indicator of every interactive ui element: a 2px accent outline, 8:1 against ground and
 * surface; a pale glow would fail WCAG 2.4.7.
 */
export const FOCUS_OUTLINE =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/**
 * The same outline on a field with its own border: drawn right at the border, it joins the accent
 * border into one 3px line instead of a second line 2px outside it.
 */
export const FOCUS_OUTLINE_FIELD =
  'focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent';

/** The same outline drawn inside the element, for items packed tightly in a list such as a menu. */
export const FOCUS_OUTLINE_INSET =
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent';

/**
 * Focuses what matches the selector once the change is drawn, so focus does not fall back to the
 * page while the element is still to come.
 */
export function focusOnceDrawn(root: ParentNode, selector: string, injector: Injector): void {
  afterNextRender(() => root.querySelector<HTMLElement>(selector)?.focus(), { injector });
}
