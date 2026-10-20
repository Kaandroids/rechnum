import { Directive } from '@angular/core';

/** Styles a native `<input>`; the invalid state comes from `aria-invalid`. */
@Directive({
  selector: 'input[uiInput]',
  host: {
    class:
      'h-12 w-full rounded-md border border-line bg-surface px-4 text-base text-ink placeholder:text-muted ' +
      'focus:border-accent focus:ring-4 focus:ring-accent-ring focus:outline-none ' +
      'aria-invalid:border-danger aria-invalid:focus:ring-danger-surface',
  },
})
export class UiInput {}
