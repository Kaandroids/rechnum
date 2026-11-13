import { Menu, MenuItem, MenuTrigger } from '@angular/aria/menu';
import {
  ConnectedPosition,
  createFlexibleConnectedPositionStrategy,
  createOverlayRef,
  createRepositionScrollStrategy,
  OverlayRef,
} from '@angular/cdk/overlay';
import { DomPortal } from '@angular/cdk/portal';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Directive,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
} from '@angular/core';

export type MenuAlign = 'start' | 'end';

/** Below the button, or above it when there is no room below; the other edge when there is no room beside. */
function positions(align: MenuAlign): ConnectedPosition[] {
  const other: MenuAlign = align === 'start' ? 'end' : 'start';
  return [align, other].flatMap((x) => [
    { originX: x, originY: 'bottom', overlayX: x, overlayY: 'top', offsetY: 8 },
    { originX: x, originY: 'top', overlayX: x, overlayY: 'bottom', offsetY: -8 },
  ]);
}

/**
 * A list of actions that opens from a button. Angular Aria handles the keyboard (arrow keys, Home,
 * End, typing a letter, Enter, Escape), the ARIA roles and the focus; the menu closes when focus
 * leaves it, which also covers a click outside. This component only places the list in an overlay
 * next to the button, so a panel with `overflow: hidden` cannot cut it off.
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
      'flex min-w-56 flex-col gap-0.5 rounded-md border border-line bg-surface p-2 text-ink shadow-card data-[visible=false]:hidden',
  },
  template: '<ng-content />',
})
export class UiMenu {
  /** The edge of the button the menu lines up with; `end` for buttons on the right of the page. */
  readonly align = input<MenuAlign>('start');

  private readonly menu = inject(Menu);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private overlay?: OverlayRef;

  constructor() {
    effect(() => {
      const trigger = this.menu.parent();
      if (this.menu.visible() && trigger instanceof MenuTrigger) {
        this.open(trigger.element);
      } else if (this.overlay?.hasAttached()) {
        this.overlay.detach();
      }
    });
    inject(DestroyRef).onDestroy(() => this.overlay?.dispose());
  }

  private open(origin: HTMLElement): void {
    this.overlay ??= createOverlayRef(this.injector, {
      scrollStrategy: createRepositionScrollStrategy(this.injector),
    });
    this.overlay.updatePositionStrategy(
      createFlexibleConnectedPositionStrategy(this.injector, origin)
        .withPositions(positions(this.align()))
        .withViewportMargin(16)
        .withPush(false),
    );
    if (!this.overlay.hasAttached()) {
      this.overlay.attach(new DomPortal(this.host));
    }
  }
}

/** Opens the given menu; pass the menu's `ngMenu` reference. */
@Directive({
  selector: '[uiMenuTrigger]',
  hostDirectives: [{ directive: MenuTrigger, inputs: ['menu: uiMenuTrigger', 'disabled'] }],
})
export class UiMenuTrigger {}

/** One action in a `ui-menu`; use a `button` with `type="button"`. */
@Directive({
  selector: '[uiMenuItem]',
  hostDirectives: [{ directive: MenuItem, inputs: ['value', 'disabled'] }],
  host: {
    class:
      'flex w-full cursor-pointer items-center gap-3 rounded-sm px-2.5 py-2 text-left text-sm font-bold text-ink hover:bg-ground data-[active=true]:bg-ground aria-disabled:cursor-not-allowed aria-disabled:text-muted aria-disabled:hover:bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
  },
})
export class UiMenuItem {}

/** A line between groups of items. */
@Directive({
  selector: 'hr[uiMenuSeparator]',
  host: { class: 'mx-1 my-1.5 border-subtle' },
})
export class UiMenuSeparator {}
