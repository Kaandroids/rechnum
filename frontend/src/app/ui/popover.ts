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
import { AttachedPanel, attachNextTo, PanelAlign } from './overlay';

/**
 * A panel that opens from a button, for content a menu cannot hold, such as a search field with a
 * list. It is a non-modal dialog: focus moves into it on opening (to the element marked
 * `data-autofocus`, else the first focusable one), Esc closes it and returns focus to the button, and
 * it closes when focus or a click goes elsewhere. Like `ui-menu`, it sits next to its button
 * (`attachNextTo`).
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
    // A click on a part that is not a control (padding, a heading) focuses the panel itself, so
    // focus neither falls to the page nor to a dialog around it, which would close the panel
    // before the click lands, e.g. on an option in the drawer.
    tabindex: '-1',
    '[attr.aria-label]': 'label()',
    class:
      'flex flex-col rounded-md border border-line bg-surface text-ink shadow-card outline-none',
    '[class.hidden]': '!opened()',
    '(focusout)': 'onFocusout($event)',
  },
  template: '<ng-content />',
})
export class UiPopover {
  readonly label = input.required<string>();
  /**
   * The edge of the button the panel lines up with; `end` for buttons on the right of the page.
   * Not `align`: that HTML attribute would stay on the element and right-align its text.
   */
  readonly edge = input<PanelAlign>('start');
  readonly closed = output();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private attached?: AttachedPanel;
  private origin?: HTMLElement;
  readonly opened = signal(false);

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
    this.attached = attachNextTo(this.injector, this.host.nativeElement, origin, this.edge());
    // A click on the button itself toggles; anywhere else closes.
    this.attached.overlay.outsidePointerEvents().subscribe((event) => {
      if (!origin.contains(event.target as Node)) {
        this.close(false);
      }
    });
    // Through the overlay, which hands Esc to the topmost one only: inside the drawer, Esc closes
    // this panel, not the drawer as well.
    this.attached.overlay.keydownEvents().subscribe((event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.close(true);
      }
    });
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
    this.attached?.detach();
    this.attached = undefined;
  }
}
