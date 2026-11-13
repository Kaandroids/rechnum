import { formatNumber } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  LOCALE_ID,
  output,
} from '@angular/core';
import { IsActiveMatchOptions, RouterLink, RouterLinkActive } from '@angular/router';
import { UiIcon, UiTooltip } from '../ui';
import { FOCUS_OUTLINE } from '../ui/focus';
import { NavGroup } from './navigation';
import { SIDEBAR_SHORTCUT } from './shortcut';

/** Shared by the links and the fold button, so the column reads as one list. */
const ITEM = `relative flex h-9.5 shrink-0 items-center gap-3 rounded-sm text-sm hover:bg-subtle ${FOCUS_OUTLINE}`;

/** Above these, the badge shows "99+", or "9+" on the icon's corner in the folded sidebar. */
const MAX_COUNT = 99;
const MAX_COUNT_FOLDED = 9;

// Only the path decides; a query such as ?tab=recent keeps the page current.
const SUBTREE: IsActiveMatchOptions = {
  paths: 'subset',
  queryParams: 'ignored',
  matrixParams: 'ignored',
  fragment: 'ignored',
};
const EXACT: IsActiveMatchOptions = { ...SUBTREE, paths: 'exact' };

/**
 * The column left of the page: the areas of the organization in groups, and a button that folds it
 * to its icons to give the page more room. Folded, group labels turn into lines and item labels
 * move into tooltips and accessible names; counts stay visible.
 */
@Component({
  selector: 'app-sidebar',
  imports: [RouterLink, RouterLinkActive, UiIcon, UiTooltip],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex shrink-0 flex-col gap-4 px-3 pt-2 pb-4 transition-[width] duration-200 motion-reduce:transition-none',
    '[class.w-58]': 'foldable() && !collapsed()',
    '[class.w-18]': 'foldable() && collapsed()',
  },
  template: `
    <!-- Scrolls on its own when the areas outgrow a short screen; the margin keeps focus outlines. -->
    <nav
      class="-mx-3 flex min-h-0 flex-col gap-4.5 overflow-y-auto px-3 py-1"
      aria-label="Areas of the organization"
      i18n-aria-label
    >
      @for (group of entries(); track $index) {
        <div class="flex flex-col gap-0.5">
          @if (group.label) {
            @if (collapsed()) {
              <hr class="mx-2.5 mb-2 border-line" />
            } @else {
              <span class="px-3 pb-1.5 font-mono text-xs tracking-widest text-muted uppercase">
                {{ group.label }}
              </span>
            }
          }
          @for (entry of group.items; track entry.item.path) {
            <a
              [routerLink]="entry.item.path"
              routerLinkActive
              [routerLinkActiveOptions]="entry.item.exact ? EXACT : SUBTREE"
              ariaCurrentWhenActive="page"
              [class]="linkClasses"
              [class.px-3]="!collapsed()"
              [class.justify-center]="collapsed()"
              [attr.aria-label]="entry.name"
              [uiTooltip]="collapsed() ? entry.item.label : ''"
              tooltipSide="end"
              (click)="followed($event)"
            >
              <ui-icon [path]="entry.item.icon" />
              @if (!collapsed()) {
                <span class="flex-1">{{ entry.item.label }}</span>
              }
              @if (entry.count) {
                <!-- Marker orange: the only color for what waits for the user. -->
                <span
                  class="flex items-center justify-center rounded-full bg-marker font-extrabold text-ink"
                  [class]="collapsed() ? countFolded : countOpen"
                  >{{ entry.count }}</span
                >
              }
            </a>
          }
        </div>
      }
    </nav>
    @if (foldable()) {
      <button
        type="button"
        [class]="buttonClasses"
        [class.px-3]="!collapsed()"
        [class.justify-center]="collapsed()"
        [attr.aria-label]="label()"
        [attr.aria-keyshortcuts]="keyShortcut"
        [uiTooltip]="hint()"
        tooltipSide="end"
        (click)="toggled.emit()"
      >
        <ui-icon [path]="icon()" />
        @if (!collapsed()) {
          <span i18n>Collapse</span>
        }
      </button>
    }
  `,
})
export class Sidebar {
  readonly groups = input.required<NavGroup[]>();
  readonly collapsed = input.required<boolean>();
  /** In the drawer of small screens the sidebar is always open and has no fold button. */
  readonly foldable = input(true);
  readonly toggled = output();
  /** Also for the current page, which the router does not navigate to again. */
  readonly linkFollowed = output();

  protected readonly EXACT = EXACT;
  protected readonly SUBTREE = SUBTREE;
  // Styled from aria-current, so the look follows what screen readers hear. Variants come after
  // plain utilities in Tailwind's output, so the heavier weight always wins.
  protected readonly linkClasses = `${ITEM} font-bold text-ink aria-[current=page]:bg-subtle aria-[current=page]:font-extrabold aria-[current=page]:shadow-[inset_3px_0_0_var(--color-ink)]`;
  protected readonly buttonClasses = `${ITEM} mt-auto font-bold text-muted hover:text-ink`;
  protected readonly countOpen = 'h-5 min-w-5.5 px-1.5 text-xs';
  // On the icon's corner, cut out of the background by a ring in the ground color.
  protected readonly countFolded =
    'absolute top-0.5 right-0.5 h-4 min-w-4 px-1 text-xs leading-none ring-2 ring-ground';
  protected readonly keyShortcut = SIDEBAR_SHORTCUT.aria;
  private readonly keyHint = SIDEBAR_SHORTCUT.hint;

  protected readonly icon = computed(() =>
    this.collapsed()
      ? 'M2.5 2.5h11v11h-11zM6 2.5v11M8.5 6l2 2-2 2'
      : 'M2.5 2.5h11v11h-11zM6 2.5v11M10.5 6L8.5 8l2 2',
  );
  protected readonly label = computed(() =>
    this.collapsed() ? $localize`Expand sidebar` : $localize`Collapse sidebar`,
  );
  private readonly locale = inject(LOCALE_ID);

  protected followed(event: MouseEvent) {
    if (opensInPlace(event)) {
      this.linkFollowed.emit();
    }
  }

  /**
   * The items with what the template shows of them. The count gets words in the name, "Inbox, 4
   * open" instead of "Inbox4", and its exact number; folded, the name also carries the label.
   */
  protected readonly entries = computed(() =>
    this.groups().map((group) => ({
      label: group.label,
      items: group.items.map((item) => {
        const count = item.count ? formatNumber(item.count, this.locale) : null;
        const named = count ? $localize`${item.label}:label:, ${count}:count: open` : null;
        return {
          item,
          count: capped(item.count, count, this.collapsed() ? MAX_COUNT_FOLDED : MAX_COUNT),
          name: named ?? (this.collapsed() ? item.label : null),
        };
      }),
    })),
  );

  protected readonly hint = computed(() =>
    this.collapsed()
      ? $localize`Expand (${this.keyHint}:shortcut:)`
      : $localize`Collapse (${this.keyHint}:shortcut:)`,
  );
}

/** A click with a modifier or the middle button opens a new tab; this page stays where it is. */
export function opensInPlace(event: MouseEvent): boolean {
  return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}

function capped(count: number | undefined, formatted: string | null, max: number): string | null {
  return count && count > max ? `${max}+` : formatted;
}
