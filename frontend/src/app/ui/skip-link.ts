import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { FOCUS_OUTLINE } from './focus';

/**
 * The first stop for keyboard users: hidden until focused, it moves focus past the header and the
 * navigation to the page. A button, because an in-page link (`#main`) would resolve against the
 * base URL and lead to the start page when opened in a new tab.
 */
@Component({
  selector: 'ui-skip-link',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="sr-only cursor-pointer rounded-md border border-line bg-surface font-bold text-ink shadow-card focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20 focus:px-4 focus:py-2 ${FOCUS_OUTLINE}"
      (click)="skip()"
    >
      <ng-content />
    </button>
  `,
})
export class UiSkipLink {
  /** The id of the element that gets focus; it needs `tabindex="-1"` unless it is focusable. */
  readonly target = input.required<string>();

  private readonly document = inject(DOCUMENT);

  protected skip(): void {
    this.document.getElementById(this.target())?.focus();
  }
}
