import { Menu, MenuItem, MenuTrigger } from '@angular/aria/menu';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Directive,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  signal,
} from '@angular/core';
import { FOCUS_OUTLINE_INSET } from './focus';
import { AttachedPanel, attachNextTo, PanelAlign } from './overlay';

export type MenuAlign = PanelAlign;

/**
 * A list of actions that opens from a button. Angular Aria handles the keyboard (arrow keys, Home,
 * End, typing a letter, Enter, Escape), the ARIA roles and the focus; the menu closes when focus
 * leaves it, which also covers a click outside. This component only places the list next to the
 * button: in the browser's top layer, so a panel with `overflow: hidden` cannot cut it off, but
 * right after the button in the page, so Tab and Shift+Tab continue from there.
 *
 * Items report their `value` through `itemSelected`. Enter does not follow links inside a menu, so
 * navigation happens in the handler.
 *
 * ```html
 * <button uiButton="secondary" type="button" [uiMenuTrigger]="actions">Actions</button>
 * <ui-menu #actions="ngMenu" (itemSelected)="run($event)">
 *   <button uiMenuItem type="button" value="resend">Resend</button>
 * </ui-menu>
 * ```
 */
@Component({
  selector: 'ui-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  hostDirectives: [{ directive: Menu, outputs: ['itemSelected'] }],
  host: {
    class:
      'flex min-w-56 flex-col gap-0.5 rounded-md border border-line bg-surface p-2 text-ink shadow-card',
    // Shown only in the overlay: without a rendered button, Aria would count the menu as visible.
    '[class.hidden]': '!opened()',
  },
  template: '<ng-content />',
})
export class UiMenu {
  /**
   * The edge of the button the menu lines up with; `end` for buttons on the right of the page.
   * Not `align`: that HTML attribute would stay on the element and right-align its text.
   */
  readonly edge = input<MenuAlign>('start');

  private readonly menu = inject(Menu);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private attached?: AttachedPanel;
  protected readonly opened = signal(false);

  constructor() {
    effect(() => {
      const trigger = this.menu.parent();
      if (this.menu.visible() && trigger instanceof MenuTrigger) {
        this.open(trigger.element);
      } else {
        this.close();
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.close();
      // Detaching puts the element back at its place in the page, which may still be on screen
      // when only the menu is removed.
      this.host.nativeElement.remove();
    });
  }

  private open(origin: HTMLElement): void {
    this.attached ??= attachNextTo(this.injector, this.host.nativeElement, origin, this.edge());
    this.opened.set(true);
  }

  private close(): void {
    this.opened.set(false);
    this.attached?.detach();
    this.attached = undefined;
  }
}

/**
 * Opens the given menu; pass the menu's `ngMenu` reference. Disable the button with its native
 * `disabled`, so it leaves the tab order and gets the disabled look.
 */
@Directive({
  selector: '[uiMenuTrigger]',
  hostDirectives: [{ directive: MenuTrigger, inputs: ['menu: uiMenuTrigger'] }],
})
export class UiMenuTrigger {}

/**
 * One action in a `ui-menu`; use a `button` with `type="button"`. Typing a letter jumps to the item
 * whose text starts with it; set `searchTerm` when the text holds more than the label.
 */
@Directive({
  selector: '[uiMenuItem]',
  hostDirectives: [{ directive: MenuItem, inputs: ['value', 'disabled', 'searchTerm'] }],
  host: {
    class: `flex w-full cursor-pointer items-center gap-3 rounded-sm px-2.5 py-2 text-left text-sm font-bold text-ink hover:bg-ground data-[active=true]:bg-ground aria-disabled:cursor-not-allowed aria-disabled:text-muted aria-disabled:hover:bg-transparent ${FOCUS_OUTLINE_INSET}`,
  },
})
export class UiMenuItem {
  constructor() {
    const item = inject(MenuItem);
    afterNextRender(() => {
      if (!item.searchTerm()) {
        item.searchTerm.set(item.element.textContent?.trim() ?? '');
      }
    });
  }
}

/** A line between groups of items. */
@Directive({
  selector: 'hr[uiMenuSeparator]',
  host: { class: 'mx-1 my-1.5 border-subtle' },
})
export class UiMenuSeparator {}
