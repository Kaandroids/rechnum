import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { UiButton } from './button';

/** Dangerous: remove, revoke, leave. Consequential: release, make someone an owner. */
export type ConfirmTone = 'danger' | 'consequential';

export interface ConfirmOptions {
  /** A question, such as "Remove Lea Koch?". */
  title: string;
  /** The consequence in one sentence. */
  text: string;
  /** Named like the button that opened the dialog, such as "Remove". */
  action: string;
  tone?: ConfirmTone;
  /** A further detail in smaller print, such as what a record keeps of it. */
  note?: string;
  /**
   * A statement the user ticks before the action can be taken, for what rechnum cannot check itself,
   * such as "This file is no voucher that must be kept."
   */
  confirmation?: string;
}

interface ConfirmData extends ConfirmOptions {
  id: string;
}

let nextId = 0;

@Component({
  selector: 'ui-confirm-dialog',
  imports: [UiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // 440px wide as designed; on small or zoomed screens it keeps a 16px gutter and scrolls, so the
  // buttons stay reachable.
  host: {
    class:
      'flex w-110 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] flex-col gap-3.5 overflow-y-auto ' +
      'rounded-lg bg-surface p-7 shadow-card',
  },
  template: `
    <h2 [id]="data.id + '-title'" class="font-display text-xl font-extrabold wrap-anywhere">
      {{ data.title }}
    </h2>
    <p [id]="data.id + '-text'" class="text-muted">{{ data.text }}</p>
    @if (data.note) {
      <p class="text-sm text-muted wrap-anywhere">{{ data.note }}</p>
    }
    @if (data.confirmation) {
      <label
        class="flex cursor-pointer items-start gap-2.5 rounded-md border border-danger-line bg-danger-surface px-3.5 py-3 text-sm font-semibold text-danger-ink"
      >
        <input
          type="checkbox"
          class="mt-px size-4.5 shrink-0 accent-danger"
          [checked]="confirmed()"
          (change)="confirmed.set($any($event.target).checked)"
        />
        <span>{{ data.confirmation }}</span>
      </label>
    }
    <div class="mt-1.5 flex flex-wrap justify-end gap-2">
      <!-- Focus starts here, on the safe choice, even below a confirmation to tick. -->
      <button uiButton="secondary" type="button" data-initial-focus (click)="ref.close(false)" i18n>
        Cancel
      </button>
      <button
        [uiButton]="data.tone === 'consequential' ? 'primary' : 'danger'"
        type="button"
        [disabled]="data.confirmation && !confirmed()"
        (click)="ref.close(true)"
      >
        {{ data.action }}
      </button>
    </div>
  `,
})
export class UiConfirmDialog {
  protected readonly data = inject<ConfirmData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  protected readonly confirmed = signal(false);
}

/**
 * Asks before every action that cannot be undone. The CDK dialog traps focus, closes on Esc and on a
 * click outside, and returns focus to the button that opened it.
 */
@Injectable({ providedIn: 'root' })
export class UiDialogs {
  private readonly dialog = inject(Dialog);

  /** Resolves true only when the user picks the action; Esc, Cancel and a click outside resolve false. */
  confirm(options: ConfirmOptions): Promise<boolean> {
    const id = `ui-dialog-${nextId++}`;
    const ref = this.dialog.open<boolean, ConfirmData, UiConfirmDialog>(UiConfirmDialog, {
      data: { ...options, tone: options.tone ?? 'danger', id },
      role: 'alertdialog',
      // The CDK also hides the page behind with aria-hidden; aria-modal is what the alertdialog
      // pattern expects, and some screen readers rely on it alone.
      ariaModal: true,
      ariaLabelledBy: `${id}-title`,
      ariaDescribedBy: `${id}-text`,
      autoFocus: '[data-initial-focus]',
      restoreFocus: true,
      backdropClass: 'bg-ink/45',
      // The component sizes itself; the CDK would otherwise cap the pane at 80vw.
      maxWidth: 'none',
    });
    return firstValueFrom(ref.closed).then((result) => result === true);
  }
}
