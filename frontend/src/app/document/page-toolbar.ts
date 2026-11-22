import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { UiButton, UiIcon, UiSelect } from '../ui';
import { PageZoom } from './page-zoom';

/**
 * Above a document's pages: the zoom, full screen, and whatever the window puts at its end, such
 * as the page shown or the decisions of a comparison (design canvas "Belegfenster A · Zoom", #306).
 */
@Component({
  selector: 'app-page-toolbar',
  imports: [UiButton, UiIcon, UiSelect],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'group',
    // Host attributes are not translated: the name comes from $localize.
    '[attr.aria-label]': 'label',
    class: 'z-10 flex flex-wrap items-center gap-2 border-b border-subtle bg-surface px-4 py-2.5',
    // Stays in view while the pages scroll with the window, unless the screen is so short (zoomed)
    // that it would take the whole window.
    '[class]': "sticky() ? '[@media(min-height:32rem)]:sticky' : ''",
    '[style.top.px]': 'stickyTop()',
  },
  template: `
    <button
      uiButton="secondary"
      size="small"
      type="button"
      class="w-10 px-0"
      aria-label="Zoom out"
      i18n-aria-label
      aria-keyshortcuts="-"
      [disabled]="!pages().ready()"
      [attr.aria-disabled]="pages().shown() <= pages().levels[0] || null"
      (click)="pages().by(-1)"
    >
      <ui-icon name="zoomOut" [size]="16" />
    </button>
    <select
      uiSelect="small"
      aria-label="Zoom level"
      i18n-aria-label
      [disabled]="!pages().ready()"
      (change)="pages().pick($any($event.target).value)"
    >
      <option value="fit" [selected]="pages().zoom() === null">{{ pages().fitLabel() }}</option>
      @for (level of pages().levels; track level) {
        <option [value]="level" [selected]="pages().zoom() === level">{{ level }} %</option>
      }
    </select>
    <button
      uiButton="secondary"
      size="small"
      type="button"
      class="w-10 px-0"
      aria-label="Zoom in"
      i18n-aria-label
      aria-keyshortcuts="+"
      [disabled]="!pages().ready()"
      [attr.aria-disabled]="pages().shown() >= pages().levels[pages().levels.length - 1] || null"
      (click)="pages().by(1)"
    >
      <ui-icon name="zoomIn" [size]="16" />
    </button>
    <button
      [uiButton]="pages().zoom() === null ? 'primary' : 'secondary'"
      size="small"
      type="button"
      [attr.aria-pressed]="pages().zoom() === null"
      aria-keyshortcuts="0"
      [disabled]="!pages().ready()"
      (click)="pages().set(null)"
    >
      <ui-icon name="fitWidth" [size]="16" />
      <span class="max-sm:hidden" i18n>Fit width</span>
      <span class="sm:hidden" i18n>Width</span>
    </button>
    <!-- A phone shows the window full screen already; once on, it stays to turn it off. -->
    <button
      [uiButton]="pages().full() ? 'primary' : 'secondary'"
      size="small"
      type="button"
      [class.max-sm:hidden]="!pages().full()"
      [attr.aria-pressed]="pages().full()"
      [disabled]="!pages().ready()"
      (click)="pages().toggleFull()"
    >
      <ui-icon [name]="pages().full() ? 'exitFullScreen' : 'fullScreen'" [size]="16" />
      <ng-container i18n>Full screen</ng-container>
    </button>
    <span class="sr-only" aria-live="polite">{{ pages().announcement() }}</span>
    <div class="ml-auto flex flex-wrap items-center gap-2">
      <ng-content />
    </div>
  `,
})
export class PageToolbar {
  readonly pages = input.required<PageZoom>();
  /** Below what stays in view above it, such as the window's header. */
  readonly stickyTop = input(0);
  /** Off where the pages scroll on their own, below a toolbar that stays put anyway. */
  readonly sticky = input(true);
  protected readonly label = $localize`View of the pages`;
}
