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

const POSITIONS: Record<TooltipSide, ConnectedPosition[]> = {
  below: [
    { originX: 'center', originY: 'bottom', overlayX: 'center', overlayY: 'top', offsetY: 8 },
    { originX: 'center', originY: 'top', overlayX: 'center', overlayY: 'bottom', offsetY: -8 },
  ],
  above: [
    { originX: 'center', originY: 'top', overlayX: 'center', overlayY: 'bottom', offsetY: -8 },
    { originX: 'center', originY: 'bottom', overlayX: 'center', overlayY: 'top', offsetY: 8 },
  ],
  end: [
    { originX: 'end', originY: 'center', overlayX: 'start', overlayY: 'center', offsetX: 8 },
    { originX: 'start', originY: 'center', overlayX: 'end', overlayY: 'center', offsetX: -8 },
  ],
};

/** Long enough that moving the pointer across a row of icons does not flash every tooltip. */
const SHOW_DELAY = 300;
/** Long enough to move the pointer from the element onto the tooltip (WCAG 1.4.13, hoverable). */
const HIDE_DELAY = 100;

@Component({
  selector: 'ui-tooltip-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block max-w-xs rounded-sm bg-ink px-2.5 py-1.5 text-sm font-semibold text-white',
    'aria-hidden': 'true',
  },
  template: '{{ text() }}',
})
export class UiTooltipPanel {
  readonly text = input('');
}

/**
 * A short label next to an element, shown on hover and on keyboard focus, in place of `title`,
 * which keyboard and touch users never see. It only shows text the element already exposes: the
 * accessible name stays on the element (its text or `aria-label`), so screen readers do not hear
 * it twice. Escape hides it, and the pointer can move onto it (WCAG 1.4.13). An empty text turns it
 * off, such as for the labels of an expanded sidebar.
 *
 * ```html
 * <a href="/members" aria-label="Members" uiTooltip="Members" tooltipSide="end">...</a>
 * ```
 */
@Directive({
  selector: '[uiTooltip]',
  host: {
    '(mouseenter)': 'show(SHOW_DELAY)',
    '(mouseleave)': 'hide(HIDE_DELAY)',
    '(focusin)': 'showOnKeyboardFocus()',
    '(focusout)': 'hide(0)',
    '(click)': 'hide(0)',
  },
})
export class UiTooltip {
  readonly uiTooltip = input<string | null | undefined>('');
  readonly tooltipSide = input<TooltipSide>('below');

  protected readonly SHOW_DELAY = SHOW_DELAY;
  protected readonly HIDE_DELAY = HIDE_DELAY;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  private overlay?: OverlayRef;
  private panel?: ComponentRef<UiTooltipPanel>;
  private timer?: ReturnType<typeof setTimeout>;

  private readonly hideOnEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      this.hide(0);
    }
  };

  constructor() {
    effect(() => {
      const text = this.uiTooltip();
      if (text) {
        this.panel?.setInput('text', text);
      } else {
        this.hide(0);
      }
    });
    inject(DestroyRef).onDestroy(() => this.hide(0));
  }

  protected showOnKeyboardFocus(): void {
    // A click also focuses the element; the tooltip would then cover what the click opened.
    if (this.host.nativeElement.matches(':focus-visible')) {
      this.show(0);
    }
  }

  protected show(delay: number): void {
    clearTimeout(this.timer);
    if (!this.uiTooltip() || this.overlay) {
      return;
    }
    this.timer = setTimeout(() => this.attach(), delay);
  }

  protected hide(delay: number): void {
    clearTimeout(this.timer);
    if (delay) {
      this.timer = setTimeout(() => this.detach(), delay);
    } else {
      this.detach();
    }
  }

  private attach(): void {
    this.overlay = createOverlayRef(this.injector, {
      positionStrategy: createFlexibleConnectedPositionStrategy(
        this.injector,
        this.host.nativeElement,
      )
        .withPositions(POSITIONS[this.tooltipSide()])
        .withViewportMargin(8)
        .withPush(false),
    });
    this.panel = this.overlay.attach(new ComponentPortal(UiTooltipPanel, null, this.injector));
    this.panel.setInput('text', this.uiTooltip());
    // The pointer may rest on the tooltip itself without it going away.
    this.overlay.overlayElement.addEventListener('mouseenter', () => clearTimeout(this.timer));
    this.overlay.overlayElement.addEventListener('mouseleave', () => this.hide(HIDE_DELAY));
    this.document.addEventListener('keydown', this.hideOnEscape, true);
  }

  private detach(): void {
    if (this.overlay) {
      this.overlay.dispose();
      this.overlay = undefined;
      this.panel = undefined;
      this.document.removeEventListener('keydown', this.hideOnEscape, true);
    }
  }
}
