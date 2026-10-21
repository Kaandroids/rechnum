import { Directive } from '@angular/core';

/** The highlighter-pen accent of the design, on `<mark>`, which also tells assistive tech. */
@Directive({
  selector: 'mark[uiMarker]',
  host: { class: 'rounded-sm bg-marker px-1 text-ink' },
})
export class UiMarker {}
