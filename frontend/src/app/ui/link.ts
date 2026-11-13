import { Directive } from '@angular/core';
import { FOCUS_OUTLINE } from './focus';

/** Styles a native `<a>`, or a `<button>` that should look like a link, as an inline text link. */
@Directive({
  selector: 'a[uiLink], button[uiLink]',
  host: {
    class: `cursor-pointer rounded-sm font-semibold text-accent hover:text-accent-strong ${FOCUS_OUTLINE}`,
  },
})
export class UiLink {}
