import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { UiTooltip } from '../ui';
import { FOCUS_OUTLINE } from '../ui/focus';
import { NavGroup, NavItem } from './navigation';
import { SIDEBAR_SHORTCUT } from './shortcut';

/** Shared by the links and the fold button, so the column reads as one list. */
const ITEM = `relative flex h-9.5 items-center gap-3 rounded-sm text-sm font-bold hover:bg-subtle ${FOCUS_OUTLINE}`;

/**
 * The column left of the page: the areas of the organization in groups, and a button that folds it
 * to its icons to give the page more room. Folded, group labels turn into lines and item labels
 * move into tooltips and accessible names; counts stay visible.
 */
@Component({
  selector: 'app-sidebar',
  imports: [RouterLink, RouterLinkActive, UiTooltip],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex shrink-0 flex-col gap-4 px-3 pt-2 pb-4 transition-[width] duration-200 motion-reduce:transition-none',
    '[class.w-58]': '!collapsed()',
    '[class.w-18]': 'collapsed()',
  },
  template: `
    <nav class="flex flex-col gap-4.5" aria-label="Areas of the organization" i18n-aria-label>
      @for (group of groups(); track $index) {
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
          @for (item of group.items; track item.path) {
            <a
              [routerLink]="item.path"
              routerLinkActive="bg-subtle font-extrabold shadow-[inset_3px_0_0_var(--color-ink)]"
              [routerLinkActiveOptions]="{ exact: item.path === '/' }"
              ariaCurrentWhenActive="page"
              [class]="linkClasses"
              [class.px-3]="!collapsed()"
              [class.justify-center]="collapsed()"
              [attr.aria-label]="collapsed() || item.count ? name(item) : null"
              [uiTooltip]="collapsed() ? item.label : ''"
              tooltipSide="end"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
                class="shrink-0"
              >
                <path [attr.d]="item.icon" />
              </svg>
              @if (!collapsed()) {
                <span class="flex-1">{{ item.label }}</span>
              }
              @if (item.count) {
                <!-- Marker orange: the only color for what waits for the user. -->
                <span
                  class="flex items-center justify-center rounded-full bg-marker font-extrabold text-ink"
                  [class]="collapsed() ? countFolded : countOpen"
                  >{{ item.count }}</span
                >
              }
            </a>
          }
        </div>
      }
    </nav>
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
      <svg
        width="18"
        height="18"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        class="shrink-0"
      >
        <path [attr.d]="icon()" />
      </svg>
      @if (!collapsed()) {
        <span i18n>Collapse</span>
      }
    </button>
  `,
})
export class Sidebar {
  readonly groups = input.required<NavGroup[]>();
  readonly collapsed = input.required<boolean>();
  readonly toggled = output();

  protected readonly linkClasses = `${ITEM} text-ink`;
  protected readonly buttonClasses = `${ITEM} mt-auto text-muted hover:text-ink`;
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
  /** The count gets words in the name: "Inbox, 4 open" instead of "Inbox4"; folded, the label too. */
  protected name(item: NavItem): string {
    return item.count ? $localize`${item.label}:label:, ${item.count}:count: open` : item.label;
  }

  protected readonly hint = computed(() =>
    this.collapsed()
      ? $localize`Expand (${this.keyHint}:shortcut:)`
      : $localize`Collapse (${this.keyHint}:shortcut:)`,
  );
}
