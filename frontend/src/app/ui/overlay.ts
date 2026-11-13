import {
  ConnectedPosition,
  createFlexibleConnectedPositionStrategy,
  createOverlayRef,
  OverlayRef,
} from '@angular/cdk/overlay';
import { DomPortal } from '@angular/cdk/portal';
import { DOCUMENT } from '@angular/common';
import { Injector } from '@angular/core';

/** The edge of the button a panel lines up with; `end` for buttons on the right of the page. */
export type PanelAlign = 'start' | 'end';

/** Below the button, or above it when there is no room below; the other edge when there is no room beside. */
function belowOrAbove(align: PanelAlign): ConnectedPosition[] {
  const other: PanelAlign = align === 'start' ? 'end' : 'start';
  return [align, other].flatMap((x) => [
    { originX: x, originY: 'bottom', overlayX: x, overlayY: 'top', offsetY: 8 },
    { originX: x, originY: 'top', overlayX: x, overlayY: 'bottom', offsetY: -8 },
  ]);
}

export interface AttachedPanel {
  readonly overlay: OverlayRef;
  /** Puts the panel back at its place in the page and stops following scrolling. */
  detach(): void;
}

/**
 * Shows a menu or popover next to the button that opened it: in the browser's top layer, so a
 * container with `overflow: hidden` cannot cut it off, but right after the button in the page, so
 * Tab and Shift+Tab continue from there. The place in the page is fixed when the overlay is
 * created, so each opening attaches anew.
 */
export function attachNextTo(
  injector: Injector,
  panel: HTMLElement,
  origin: HTMLElement,
  align: PanelAlign,
): AttachedPanel {
  const document = injector.get(DOCUMENT);
  const overlay = createOverlayRef(injector, {
    positionStrategy: createFlexibleConnectedPositionStrategy(injector, origin)
      .withPositions(belowOrAbove(align))
      .withViewportMargin(16)
      .withPush(false)
      .withPopoverLocation('inline'),
  });
  overlay.attach(new DomPortal(panel));
  // Follows scrolling of the page and of any container around the button: scroll events do not
  // bubble, so they are caught on the way down. Scrolling inside the panel moves nothing.
  const reposition = (event: Event) => {
    if (!panel.contains(event.target as Node)) {
      overlay.updatePosition();
    }
  };
  document.addEventListener('scroll', reposition, { capture: true, passive: true });
  return {
    overlay,
    detach: () => {
      overlay.dispose();
      document.removeEventListener('scroll', reposition, { capture: true });
    },
  };
}
