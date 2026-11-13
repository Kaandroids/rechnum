import {
  ConnectedPosition,
  createFlexibleConnectedPositionStrategy,
  createOverlayRef,
  OverlayRef,
} from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ComponentRef,
  DestroyRef,
  Directive,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
} from '@angular/core';

export type TooltipSide = 'below' | 'above' | 'end';

// No offset: the panel's transparent padding makes the gap, so the pointer never leaves the
// tooltip on its way from the element onto it.

const POSITIONS: Record<TooltipSide, ConnectedPosition[]> = {
  below: [
    { originX: 'center', originY: 'bottom', overlayX: 'center', overlayY: 'top' },
    { originX: 'center', originY: 'top', overlayX: 'center', overlayY: 'bottom' },
  ],
  above: [
    { originX: 'center', originY: 'top', overlayX: 'center', overlayY: 'bottom' },
    { originX: 'center', originY: 'bottom', overlayX: 'center', overlayY: 'top' },
  ],
  end: [
    { originX: 'end', originY: 'center', overlayX: 'start', overlayY: 'center' },
    { originX: 'start', originY: 'center', overlayX: 'end', overlayY: 'center' },
  ],
};

/** Long enough that moving the pointer across a row of icons does not flash every tooltip. */
const SHOW_DELAY = 300;
const HIDE_DELAY = 100;

@Component({
  selector: 'ui-tooltip-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block p-2', 'aria-hidden': 'true' },
  template: `<span
    class="block max-w-xs rounded-sm bg-ink px-2.5 py-1.5 text-sm font-semibold text-white"
    >{{ text() }}</span
  >`,
})
export class UiTooltipPanel {
  readonly text = input('');
}

/**
 * A short label next to an element, shown on hover and on keyboard focus, in place of `title`,
 * which keyboard and touch users never see. It only shows text the element already exposes: the
 * accessible name stays on the element (its text or `aria-label`), so screen readers do not hear
 * it twice. Escape hides it, the pointer can move onto it, and it stays while the element has
 * keyboard focus (WCAG 1.4.13). An empty text turns it off, such as for the labels of an expanded
 * sidebar.
 *
 * ```html
 * <a href="/members" aria-label="Members" uiTooltip="Members" tooltipSide="end">...</a>
 * ```
 */
@Directive({
  selector: '[uiTooltip]',
  host: {
    '(mouseenter)': 'onPointerEnter()',
    '(mouseleave)': 'onPointerLeave()',
    '(focusin)': 'onFocusIn($event)',
    '(focusout)': 'onFocusOut()',
    '(click)': 'hide()',
  },
})
export class UiTooltip {
  readonly uiTooltip = input<string | null | undefined>('');
  readonly tooltipSide = input<TooltipSide>('below');

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  private overlay?: OverlayRef;
  private panel?: ComponentRef<UiTooltipPanel>;
  private timer?: ReturnType<typeof setTimeout>;
  private focused = false;

  // Follows scrolling of the page and of any container around the element: scroll events do not
  // bubble, so they are caught on the way down.
  private readonly reposition = () => this.overlay?.updatePosition();

  constructor() {
    effect(() => {
      const text = this.uiTooltip();
      if (text) {
        this.panel?.setInput('text', text);
      } else {
        this.hide();
      }
    });
    inject(DestroyRef).onDestroy(() => this.hide());
  }

  protected onPointerEnter(): void {
    this.show(SHOW_DELAY);
  }

  protected onPointerLeave(): void {
    if (!this.focused) {
      this.hideLater();
    }
  }

  protected onFocusIn(event: FocusEvent): void {
    // A click also focuses the element; the tooltip would then cover what the click opened. The
    // target may be inside the element, such as a link in a wrapper.
    if ((event.target as Element).matches(':focus-visible')) {
      this.focused = true;
      this.show(0);
    }
  }

  protected onFocusOut(): void {
    this.focused = false;
    this.hide();
  }

  protected hide(): void {
    clearTimeout(this.timer);
    if (this.overlay) {
      this.overlay.dispose();
      this.overlay = undefined;
      this.panel = undefined;
      this.document.removeEventListener('scroll', this.reposition, { capture: true });
    }
  }

  private show(delay: number): void {
    clearTimeout(this.timer);
    if (this.uiTooltip() && !this.overlay) {
      this.timer = setTimeout(() => this.attach(), delay);
    }
  }

  private hideLater(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.hide(), HIDE_DELAY);
  }

  private attach(): void {
    this.overlay = createOverlayRef(this.injector, {
      positionStrategy: createFlexibleConnectedPositionStrategy(
        this.injector,
        this.host.nativeElement,
      )
        .withPositions(POSITIONS[this.tooltipSide()])
        .withPush(false),
    });
    this.panel = this.overlay.attach(new ComponentPortal(UiTooltipPanel, null, this.injector));
    this.panel.setInput('text', this.uiTooltip());
    const pane = this.overlay.overlayElement;
    pane.addEventListener('mouseenter', () => clearTimeout(this.timer));
    pane.addEventListener('mouseleave', () => this.onPointerLeave());
    // Through the overlay stack, so Escape only reaches the topmost overlay: it hides the tooltip
    // and leaves a dialog around the element open.
    this.overlay.keydownEvents().subscribe((event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.hide();
      }
    });
    this.document.addEventListener('scroll', this.reposition, { capture: true, passive: true });
  }
}
