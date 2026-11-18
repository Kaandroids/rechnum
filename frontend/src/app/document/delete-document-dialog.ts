import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { UiButton } from '../ui';

interface DeleteData {
  id: string;
  fileName: string;
  size: string;
  sha256Start: string;
}

let nextId = 0;

/**
 * Asks before a document is deleted for good. Rechnum cannot tell a voucher from other files, so
 * the person confirms that this file is none: vouchers are kept for eight years (§ 147 AO, ADR 0031).
 */
@Component({
  selector: 'app-delete-document-dialog',
  imports: [UiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex w-130 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] flex-col gap-3.5 overflow-y-auto ' +
      'rounded-lg bg-surface p-6 shadow-card',
  },
  template: `
    <h2 [id]="data.id + '-title'" class="font-display text-xl font-extrabold wrap-anywhere" i18n>
      Delete “{{ data.fileName }}” for good?
    </h2>
    <p [id]="data.id + '-text'" class="text-muted" i18n>
      The file cannot be restored afterwards. Invoices and other vouchers must be kept for 8 years:
      only delete what is no voucher, such as a newsletter or a wrong file.
    </p>
    <p class="text-sm text-muted" i18n>
      The audit log keeps a note that this file existed ({{ data.size }}, checksum
      <span class="font-mono text-xs">{{ data.sha256Start }}…</span>) and that you deleted it.
    </p>
    <label
      class="flex cursor-pointer items-start gap-2.5 rounded-md border border-danger-line bg-danger-surface px-3.5 py-3 text-sm font-semibold text-danger-ink"
    >
      <input
        type="checkbox"
        class="mt-px size-4.5 shrink-0 accent-danger"
        [checked]="confirmed()"
        (change)="confirmed.set($any($event.target).checked)"
      />
      <span i18n>I confirm: this file is no voucher that must be kept.</span>
    </label>
    <div class="mt-1 flex flex-wrap justify-end gap-2">
      <!-- First in the DOM, so focus starts on the safe choice. -->
      <button uiButton="secondary" type="button" (click)="ref.close(false)" i18n>Cancel</button>
      <button
        uiButton="danger"
        type="button"
        [disabled]="!confirmed()"
        (click)="ref.close(true)"
        i18n
      >
        Delete for good
      </button>
    </div>
  `,
})
export class DeleteDocumentDialog {
  protected readonly data = inject<DeleteData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  protected readonly confirmed = signal(false);
}

/** Opens the dialog; resolves true only when the person confirmed and chose to delete. */
@Injectable({ providedIn: 'root' })
export class DeleteDocumentDialogs {
  private readonly dialog = inject(Dialog);

  ask(document: { fileName: string; size: string; sha256Start: string }): Promise<boolean> {
    const id = `delete-document-${nextId++}`;
    const ref = this.dialog.open<boolean, DeleteData, DeleteDocumentDialog>(DeleteDocumentDialog, {
      data: { ...document, id },
      role: 'alertdialog',
      ariaModal: true,
      ariaLabelledBy: `${id}-title`,
      ariaDescribedBy: `${id}-text`,
      autoFocus: 'first-tabbable',
      restoreFocus: true,
      backdropClass: 'bg-ink/45',
      maxWidth: 'none',
    });
    return firstValueFrom(ref.closed).then((result) => result === true);
  }
}
