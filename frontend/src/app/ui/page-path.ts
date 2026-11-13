import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FOCUS_OUTLINE } from './focus';

export interface PathPart {
  label: string;
  url: string;
}

/**
 * Where the page sits, such as "Muster GmbH / Invoices / RE-2026-0142": the projected content
 * first (the organization), then the parts. Earlier parts link back up; the last one is the page.
 */
@Component({
  selector: 'ui-page-path',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0' },
  template: `
    <nav class="min-w-0" aria-label="Path" i18n-aria-label>
      <ol class="flex min-w-0 items-center gap-1">
        <li class="flex shrink-0 items-center"><ng-content /></li>
        @for (part of parts(); track part.url; let last = $last) {
          <li class="flex min-w-0 items-center gap-1">
            <span aria-hidden="true" class="px-0.5 text-xl font-light text-line-strong">/</span>
            @if (last) {
              <span aria-current="page" class="truncate px-2 py-1.5 font-extrabold">{{
                part.label
              }}</span>
            } @else {
              <a [routerLink]="part.url" [class]="linkClasses">{{ part.label }}</a>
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
