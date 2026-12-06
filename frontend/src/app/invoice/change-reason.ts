import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject, input, model, signal } from '@angular/core';
import { ValueChange } from '../api';
import {
  ROUND_OVERLAY,
  ROUND_OVERLAY_PANE,
  UiButton,
  UiChoiceGroup,
  UiFormField,
  UiInput,
} from '../ui';
import { reasonLabel } from './invoice-values';

/** The reasons a person may give for a change, in the order they are offered. */
const REASONS: ValueChange.ReasonEnum[] = [
  'WRONGLY_READ',
  'INCOMPLETELY_READ',
  'CLARIFIED_WITH_SENDER',
  'OWN_ENTRY_CORRECTED',
  'OTHER',
];

/** A reason as given: none, one of the list, or "Other reason" with the person's own words. */
interface Reason {
  reason: ValueChange.ReasonEnum | '';
  words: string;
}

/**
 * Why a change is made, as a button in an edit dialog's bar left of its buttons that says the
 * reason given, and opens a dialog to give one (design canvas "Position bearbeiten").
 */
@Component({
  selector: 'app-change-reason',
  imports: [UiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <!-- Lighter than Cancel and Save beside it: a text button, in the primary's ink. -->
    <!-- On the buttons' line whatever its length: it takes the room left, the reason cut short
         where there is too little. Given, "Grund" small above the reason, the lines close. -->
    <button
      uiButton="text"
      size="stacked"
      type="button"
      class="mr-auto min-w-0 flex-1 basis-0 items-start! text-left text-ink! underline-offset-4 hover:underline"
      data-field="reason"
      aria-haspopup="dialog"
      [attr.aria-invalid]="error() ? true : null"
      [attr.aria-describedby]="error() ? 'reason-error' : null"
      (click)="open()"
    >
      @if (reason(); as reason) {
        <span class="text-xs font-semibold text-muted" i18n>Reason</span>
        <span class="max-w-full truncate">{{ label(reason) }}</span>
      } @else {
        <span class="max-w-full truncate" i18n>Give a reason</span>
      }
    </button>
    @if (error(); as error) {
      <p id="reason-error" class="order-first basis-full text-sm font-semibold text-danger">
        {{ error }}
      </p>
    }
  `,
})
export class ChangeReason {
  private readonly dialog = inject(Dialog);

  /** The reason chosen; empty for none. */
  readonly reason = model<ValueChange.ReasonEnum | ''>('');
  /** The person's own words, for "Other reason" only. */
  readonly words = model('');
  /** What keeps the reason from being saved. */
  readonly error = input<string | null>(null);

  /** The button says what it is for and what is given: "Grund: Falsch gelesen". */
  protected readonly label = reasonLabel;

  protected open(): void {
    const ref = this.dialog.open<Reason, Reason, ReasonDialog>(ReasonDialog, {
      data: { reason: this.reason(), words: this.words() },
      ariaModal: true,
      ariaLabelledBy: 'reason-dialog-title',
      // On the reason chosen, as a radio group takes focus.
      autoFocus: 'input[type=radio]:checked',
      restoreFocus: true,
      backdropClass: 'bg-ink/45',
      panelClass: ROUND_OVERLAY_PANE,
      maxWidth: 'none',
    });
    ref.closed.subscribe((given) => {
      if (given) {
        this.reason.set(given.reason);
        // Words for another reason are not kept for this one.
        this.words.set(given.reason === 'OTHER' ? given.words : '');
      }
    });
  }
}

/** The reasons to choose from, and with "Other reason" a line for the person's own words. */
@Component({
  selector: 'app-reason-dialog',
  imports: [UiButton, UiChoiceGroup, UiFormField, UiInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex w-120 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] flex-col overflow-y-auto ' +
      `bg-surface ${ROUND_OVERLAY}`,
  },
  template: `
    <form class="flex flex-col" novalidate (submit)="$event.preventDefault(); apply()">
      <div class="flex flex-col gap-0.5 border-b border-line px-6 py-3">
        <h2 id="reason-dialog-title" class="font-display text-xl font-extrabold" i18n>
          Reason for the change
        </h2>
        <p class="text-sm text-muted" i18n>Optional. It is kept with the change in the log.</p>
      </div>
      <div class="flex flex-col gap-4 px-6 py-5">
        <ui-choice-group
          label="Reason"
          i18n-label
          [choices]="choices"
          [value]="reason()"
          (valueChange)="choose($event)"
        />
        @if (reason() === 'OTHER') {
          <ui-form-field label="In your own words" i18n-label [required]="true" [error]="error()">
            <input
              uiInput
              aria-required="true"
              data-field="reason-words"
              maxlength="200"
              [value]="words()"
              (input)="words.set($any($event.target).value); error.set(null)"
            />
          </ui-form-field>
        }
      </div>
      <div class="flex justify-end gap-2 border-t border-line px-6 py-3.5">
        <button uiButton="secondary" type="button" (click)="ref.close()" i18n>Cancel</button>
        <button uiButton="primary" type="submit" i18n>Apply</button>
      </div>
    </form>
  `,
})
export class ReasonDialog {
  protected readonly ref = inject<DialogRef<Reason>>(DialogRef);
  private readonly data = inject<Reason>(DIALOG_DATA);

  protected readonly reason = signal<ValueChange.ReasonEnum | ''>(this.data.reason);
  protected readonly words = signal(this.data.words);
  protected readonly error = signal<string | null>(null);
  protected readonly choices = [
    { value: '', label: $localize`No reason` },
    ...REASONS.map((reason) => ({ value: reason, label: reasonLabel(reason) })),
  ];

  protected choose(value: string): void {
    this.reason.set(value as ValueChange.ReasonEnum | '');
    this.error.set(null);
  }

  protected apply(): void {
    const words = this.words().trim();
    if (this.reason() === 'OTHER' && !words) {
      this.error.set($localize`Please describe the reason in your own words.`);
      document.querySelector<HTMLElement>('[data-field="reason-words"]')?.focus();
      return;
    }
    this.ref.close({ reason: this.reason(), words });
  }
}
