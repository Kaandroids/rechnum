import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject, Injectable } from '@angular/core';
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
    <h2 [id]="data.id + '-title'" class="font-display text-xl font-extrabold">{{ data.title }}</h2>
    <p [id]="data.id + '-text'" class="text-muted">{{ data.text }}</p>
    <div class="mt-1.5 flex flex-wrap justify-end gap-2">
      <!-- First in the DOM, so focus starts on the safe choice. -->
      <button uiButton="secondary" type="button" (click)="ref.close(false)" i18n>Cancel</button>
      <button
        [uiButton]="data.tone === 'consequential' ? 'primary' : 'danger'"
        type="button"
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
      autoFocus: 'first-tabbable',
      restoreFocus: true,
      backdropClass: 'bg-ink/45',
      // The component sizes itself; the CDK would otherwise cap the pane at 80vw.
      maxWidth: 'none',
    });
    return firstValueFrom(ref.closed).then((result) => result === true);
  }
}
