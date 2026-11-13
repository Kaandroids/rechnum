import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { UiTooltip } from '../ui';
import { FOCUS_OUTLINE } from '../ui/focus';

/** The shortcut as people know it on their system: ⌘ on Apple devices, Ctrl elsewhere. */
const IS_APPLE = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

/**
 * The column left of the page. It holds the areas of the organization (#170) and folds to its icons
 * to give the page more room.
 */
@Component({
  selector: 'app-sidebar',
  imports: [UiTooltip],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex shrink-0 flex-col gap-4 px-3 pt-2 pb-4 transition-[width] duration-200 motion-reduce:transition-none',
    '[class.w-58]': '!collapsed()',
    '[class.w-18]': 'collapsed()',
  },
  template: `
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
  readonly collapsed = input.required<boolean>();
  readonly toggled = output();

  protected readonly buttonClasses = `mt-auto flex h-9.5 items-center gap-3 rounded-sm text-sm font-bold text-muted hover:bg-subtle hover:text-ink ${FOCUS_OUTLINE}`;
  protected readonly keyShortcut = IS_APPLE ? 'Meta+\\' : 'Control+\\';
  private readonly keyHint = IS_APPLE ? '⌘\\' : 'Ctrl+\\';

  protected readonly icon = computed(() =>
    this.collapsed()
      ? 'M2.5 2.5h11v11h-11zM6 2.5v11M8.5 6l2 2-2 2'
      : 'M2.5 2.5h11v11h-11zM6 2.5v11M10.5 6L8.5 8l2 2',
  );
  protected readonly label = computed(() =>
    this.collapsed() ? $localize`Expand sidebar` : $localize`Collapse sidebar`,
  );
  protected readonly hint = computed(() =>
    this.collapsed()
      ? $localize`Expand (${this.keyHint}:shortcut:)`
      : $localize`Collapse (${this.keyHint}:shortcut:)`,
  );
}
