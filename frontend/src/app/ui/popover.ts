import {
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
  ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
} from '@angular/core';
import { belowOrAbove, MenuAlign } from './menu';

/**
 * A panel that opens from a button, for content a menu cannot hold, such as a search field with a
 * list. It is a non-modal dialog: focus moves into it on opening (to the element marked
 * `data-autofocus`, else the first focusable one), Esc closes it and returns focus to the button, and
 * it closes when focus or a click goes elsewhere. Like `ui-menu`, it sits in the browser's top
 * layer right after the button in the page, so Tab continues from there.
 *
 * ```html
 * <button #button type="button" aria-haspopup="dialog" [attr.aria-expanded]="panel.opened()"
 *   (click)="panel.toggle(button)">Organization</button>
 * <ui-popover #panel="uiPopover" label="Switch organization">…</ui-popover>
 * ```
 */
@Component({
  selector: 'ui-popover',
  exportAs: 'uiPopover',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'dialog',
    '[attr.aria-label]': 'label()',
    class: 'flex flex-col rounded-md border border-line bg-surface text-ink shadow-card',
    '[class.hidden]': '!opened()',
    '(keydown.escape)': 'close(true)',
    '(focusout)': 'onFocusout($event)',
  },
  template: '<ng-content />',
})
export class UiPopover {
  readonly label = input.required<string>();
  /** The edge of the button the panel lines up with; `end` for buttons on the right of the page. */
  readonly align = input<MenuAlign>('start');
  readonly closed = output();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  private overlay?: OverlayRef;
  private origin?: HTMLElement;
  readonly opened = signal(false);

  private readonly reposition = () => this.overlay?.updatePosition();

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.dispose();
      this.host.nativeElement.remove();
    });
  }

  toggle(origin: HTMLElement): void {
    if (this.opened()) {
      this.close(true);
    } else {
      this.open(origin);
    }
  }

  open(origin: HTMLElement): void {
    if (this.opened()) {
      return;
    }
    this.origin = origin;
    // The place in the page is fixed when the overlay is created, so each opening gets a new one.
    this.overlay = createOverlayRef(this.injector, {
      positionStrategy: createFlexibleConnectedPositionStrategy(this.injector, origin)
        .withPositions(belowOrAbove(this.align()))
        .withViewportMargin(16)
        .withPush(false)
        .withPopoverLocation('inline'),
    });
    this.overlay.attach(new DomPortal(this.host));
    // A click on the button itself toggles; anywhere else closes.
    this.overlay.outsidePointerEvents().subscribe((event) => {
      if (!origin.contains(event.target as Node)) {
        this.close(false);
      }
    });
    this.document.addEventListener('scroll', this.reposition, { capture: true, passive: true });
    this.opened.set(true);
    afterNextRender(
      () => {
        const panel = this.host.nativeElement;
        const first =
          panel.querySelector<HTMLElement>('[data-autofocus]') ??
          panel.querySelector<HTMLElement>('input, button, a[href], [tabindex]');
        first?.focus();
      },
      { injector: this.injector },
    );
  }

  /** Closes the panel; with `restoreFocus`, focus goes back to the button that opened it. */
  close(restoreFocus = false): void {
    if (!this.opened()) {
      return;
    }
    this.dispose();
    this.opened.set(false);
    if (restoreFocus) {
      this.origin?.focus();
    }
    this.closed.emit();
  }

  protected onFocusout(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;
    // Null when focus goes to the page itself or another window; a click outside handles those.
    if (next && !this.host.nativeElement.contains(next) && next !== this.origin) {
      this.close(false);
    }
  }

  private dispose(): void {
    if (this.overlay) {
      this.overlay.dispose();
      this.overlay = undefined;
      this.document.removeEventListener('scroll', this.reposition, { capture: true });
    }
  }
}
