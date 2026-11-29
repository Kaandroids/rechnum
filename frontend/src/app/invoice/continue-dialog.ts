import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, ElementRef, inject, signal } from '@angular/core';
import { ROUND_OVERLAY, UiAlert, UiButton, UiFormField, UiIcon, UiTextarea } from '../ui';

/** At most this long, as the backend keeps it (ContinuationNote). */
export const NOTE_LENGTH = 500;
/** From here on the note says how much of it is used. */
const NOTE_NEAR = 400;

export interface ContinueDialogData {
  /** The open doubts of the reading by their value's name, such as "Amounts · Gross total". */
  doubts: string[];
  /**
   * Continues with the person's note, null for none. True once continued, or once trying again can
   * no longer help; otherwise what to say in the dialog.
   */
  send: (note: string | null) => Promise<true | string>;
}

/**
 * "Trotzdem fortsetzen" (ADR 0061, design canvas "Trotzdem fortsetzen", option B): a person confirms
 * once for the invoice that its open reading doubts stand so on the document. The doubts stay open;
 * the accounts are sought all the same, and the invoice can then be checked. Who confirmed, when and
 * the note are recorded with the invoice and in the audit log.
 */
@Component({
  selector: 'app-continue-dialog',
  imports: [UiAlert, UiButton, UiFormField, UiIcon, UiTextarea],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex w-150 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] flex-col overflow-y-auto ' +
      `bg-surface ${ROUND_OVERLAY}`,
  },
  template: `
    <form class="flex flex-col" novalidate (submit)="$event.preventDefault(); submit()">
      <div class="flex items-center gap-3 border-b border-line py-3 pr-3 pl-6">
        <h2
          id="continue-dialog-title"
          class="min-w-0 flex-1 font-display text-xl font-extrabold wrap-anywhere"
          i18n
        >
          Continue anyway?
        </h2>
        <button
          uiButton="icon"
          size="small"
          type="button"
          aria-label="Close"
          i18n-aria-label
          (click)="ref.close()"
        >
          <ui-icon name="close" [size]="16" />
        </button>
      </div>
      <div class="flex flex-col gap-4 px-6 py-5">
        @if (failure(); as failure) {
          <ui-alert>{{ failure }}</ui-alert>
        }
        <p id="continue-dialog-text" i18n>
          These doubts stay open. The accounts are sought all the same, and the invoice can be
          checked afterwards.
        </p>
        <ul
          id="continue-dialog-doubts"
          class="flex flex-col gap-1.5 rounded-md border border-attention-line bg-attention-surface px-3.5 py-3 text-sm font-semibold text-attention-ink"
        >
          @for (doubt of data.doubts; track $index) {
            <li class="flex gap-2">
              <span aria-hidden="true" class="text-attention-mark">◆</span>
              <span class="wrap-anywhere">{{ doubt }}</span>
            </li>
          }
        </ul>
        <div class="flex flex-col gap-2">
          <label
            class="flex cursor-pointer items-start gap-2.5 rounded-md border px-3.5 py-3 text-sm font-semibold"
            [class.border-line]="!boxError()"
            [class.border-danger]="boxError()"
          >
            <input
              type="checkbox"
              data-initial-focus
              class="mt-px size-4.5 shrink-0 accent-ink"
              aria-required="true"
              [attr.aria-invalid]="boxError() || null"
              [attr.aria-describedby]="boxError() ? 'continue-dialog-box-error' : null"
              [checked]="compared()"
              (change)="tick($any($event.target).checked)"
            />
            <span i18n
              >I compared these values with the document. They stand so on the document.</span
            >
          </label>
          @if (boxError()) {
            <span id="continue-dialog-box-error" class="text-sm font-semibold text-danger" i18n
              >Please confirm that you compared the values with the document.</span
            >
          }
        </div>
        <!-- The limit in the hint, which the field reads out with it; the count near the limit
             is for the eye. -->
        <ui-form-field
          label="Note (optional)"
          i18n-label
          hint="At most {{ noteLength }} characters."
          i18n-hint
        >
          <textarea
            uiTextarea
            data-field="note"
            [attr.maxlength]="noteLength"
            placeholder="Such as: the sender miscalculated, credit note requested"
            i18n-placeholder
            [value]="note()"
            (input)="note.set($any($event.target).value)"
          ></textarea>
          @if (note().length >= near) {
            <span uiFieldAction class="text-sm text-muted tabular-nums" i18n
              >{{ note().length }} of {{ noteLength }} characters</span
            >
          }
        </ui-form-field>
      </div>
      <div class="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-3.5">
        <button uiButton="secondary" type="button" (click)="ref.close()" i18n>Cancel</button>
        <!-- Looks disabled until the box is ticked, yet says why when pressed: a disabled button
             would say nothing. -->
        <button
          uiButton="primary"
          type="submit"
          [attr.aria-disabled]="!compared() || sending() || null"
          i18n
        >
          Continue anyway
        </button>
      </div>
    </form>
  `,
})
export class ContinueDialog {
  protected readonly data = inject<ContinueDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly noteLength = NOTE_LENGTH;
  protected readonly near = NOTE_NEAR;
  protected readonly compared = signal(false);
  protected readonly note = signal('');
  protected readonly boxError = signal(false);
  protected readonly sending = signal(false);
  protected readonly failure = signal<string | null>(null);

  protected tick(checked: boolean): void {
    this.compared.set(checked);
    if (checked) {
      this.boxError.set(false);
    }
  }

  protected async submit(): Promise<void> {
    if (this.sending()) {
      return;
    }
    if (!this.compared()) {
      this.boxError.set(true);
      this.host.nativeElement.querySelector<HTMLElement>('input[type=checkbox]')?.focus();
      return;
    }
    this.sending.set(true);
    this.failure.set(null);
    const outcome = await this.data.send(this.note().trim() || null);
    this.sending.set(false);
    if (outcome === true) {
      this.ref.close();
    } else {
      this.failure.set(outcome);
    }
  }
}
