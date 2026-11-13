import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FOCUS_OUTLINE } from './focus';

export interface PathPart {
  label: string;
  /** Router link commands, such as `['/', 'invoices', '42']`. */
  link: string[];
  /** The page itself: shown as text, not as a link. */
  current: boolean;
}

/**
 * Where the page sits, such as "Muster GmbH / Invoices / RE-2026-0142": the projected content
 * first (the organization), then the parts. Parts link back up, except the current page.
 */
@Component({
  selector: 'ui-page-path',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0' },
  template: `
    <nav class="min-w-0" aria-label="Path" i18n-aria-label>
      <ol class="flex min-w-0 items-center gap-1">
        <!-- Phones have no room for it: the path starts at the page. -->
        <li class="flex min-w-0 items-center" [class.max-sm:hidden]="parts().length > 0">
          <ng-content />
        </li>
        @for (part of parts(); track $index; let first = $first) {
          <!-- The organization gives way first; a long object name is cut at 240px. -->
          <li class="flex max-w-60 shrink-0 items-center gap-1 max-sm:min-w-0 max-sm:shrink">
            <span
              aria-hidden="true"
              class="px-0.5 text-xl font-light text-line-strong"
              [class.max-sm:hidden]="first"
              >/</span
            >
            @if (part.current) {
              <span aria-current="page" class="truncate px-2 py-1.5 font-extrabold">{{
                part.label
              }}</span>
            } @else {
              <a [routerLink]="part.link" [class]="linkClasses">{{ part.label }}</a>
            }
          </li>
        }
      </ol>
    </nav>
  `,
})
export class UiPagePath {
  readonly parts = input.required<PathPart[]>();

  protected readonly linkClasses = `truncate rounded-sm px-2 py-1.5 font-bold text-muted hover:bg-subtle hover:text-ink ${FOCUS_OUTLINE}`;
}
