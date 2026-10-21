import { Directive } from '@angular/core';

/** Styles a native `<a>`, or a `<button>` that should look like a link, as an inline text link. */
@Directive({
  selector: 'a[uiLink], button[uiLink]',
  host: {
    class:
      'cursor-pointer rounded-sm font-semibold text-accent hover:text-accent-strong ' +
      'focus-visible:ring-4 focus-visible:ring-accent-ring focus-visible:outline-none',
  },
})
export class UiLink {}
