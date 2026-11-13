import { Menu, MenuItem, MenuTrigger } from '@angular/aria/menu';
import {
  ConnectedPosition,
  createFlexibleConnectedPositionStrategy,
  createOverlayRef,
  OverlayRef,
} from '@angular/cdk/overlay';
import { DomPortal } from '@angular/cdk/portal';
import { DOCUMENT } from '@angular/common';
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

export type MenuAlign = 'start' | 'end';

/** Below the button, or above it when there is no room below; the other edge when there is no room beside. */
export function belowOrAbove(align: MenuAlign): ConnectedPosition[] {
  const other: MenuAlign = align === 'start' ? 'end' : 'start';
  return [align, other].flatMap((x) => [
    { originX: x, originY: 'bottom', overlayX: x, overlayY: 'top', offsetY: 8 },
    { originX: x, originY: 'top', overlayX: x, overlayY: 'bottom', offsetY: -8 },
  ]);
}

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
  /** The edge of the button the menu lines up with; `end` for buttons on the right of the page. */
  readonly align = input<MenuAlign>('start');

  private readonly menu = inject(Menu);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  private overlay?: OverlayRef;
  protected readonly opened = signal(false);

  // Follows scrolling of the page and of any container around the button: scroll events do not
  // bubble, so they are caught on the way down.
  private readonly reposition = () => this.overlay?.updatePosition();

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
    // The place in the page is fixed when the overlay is created, so each opening gets a new one.
    if (!this.overlay) {
      this.overlay = createOverlayRef(this.injector, {
        positionStrategy: createFlexibleConnectedPositionStrategy(this.injector, origin)
          .withPositions(belowOrAbove(this.align()))
          .withViewportMargin(16)
          .withPush(false)
          .withPopoverLocation('inline'),
      });
      this.overlay.attach(new DomPortal(this.host));
      this.document.addEventListener('scroll', this.reposition, { capture: true, passive: true });
    }
    this.opened.set(true);
  }

  private close(): void {
    this.opened.set(false);
    if (this.overlay) {
      this.overlay.dispose();
      this.overlay = undefined;
      this.document.removeEventListener('scroll', this.reposition, { capture: true });
    }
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
