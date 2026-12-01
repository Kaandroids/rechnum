import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { ValueChange } from '../api';
import { UiFormField, UiInput, UiSelect } from '../ui';
import { reasonLabel } from './invoice-values';

/** The reasons a person may give for a change, in the order they are offered. */
const REASONS: ValueChange.ReasonEnum[] = [
  'WRONGLY_READ',
  'INCOMPLETELY_READ',
  'CLARIFIED_WITH_SENDER',
  'OWN_ENTRY_CORRECTED',
  'OTHER',
];

/**
 * Why a change is made, in an edit dialog's bar left of its buttons (design canvas "Position
 * bearbeiten"): a choice, none given at first, and with "Other reason" the person's own words in a
 * line of their own above. Its parts take their places in the bar it stands in.
 */
@Component({
  selector: 'app-change-reason',
  imports: [UiFormField, UiInput, UiSelect],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <!-- Wide enough for "Kein Grund gegeben": where the bar has no room, on a line of its own. -->
    <div class="mr-auto min-w-56 flex-1 sm:max-w-72">
      <select
        uiSelect
        data-field="reason"
        aria-label="Reason for the change"
        i18n-aria-label
        (change)="choose($any($event.target).value)"
      >
        <option value="" [selected]="reason() === ''" i18n>No reason given</option>
        @for (choice of reasons; track choice) {
          <option [value]="choice" [selected]="reason() === choice">{{ label(choice) }}</option>
        }
      </select>
    </div>
    <!-- After the choice that asks for them, so Tab reaches them next; drawn above it. -->
    @if (reason() === 'OTHER') {
      <ui-form-field
        class="order-first basis-full"
        label="In your own words"
        i18n-label
        [required]="true"
        [error]="error()"
      >
        <input
          uiInput
          aria-required="true"
          data-field="reason-words"
          maxlength="200"
          [value]="words()"
          (input)="words.set($any($event.target).value)"
        />
      </ui-form-field>
    }
  `,
})
export class ChangeReason {
  /** The reason chosen; empty for none. */
  readonly reason = model<ValueChange.ReasonEnum | ''>('');
  /** The person's own words, for "Other reason" only. */
  readonly words = model('');
  /** What keeps the own words from being saved. */
  readonly error = input<string | null>(null);

  protected readonly reasons = REASONS;
  protected readonly label = reasonLabel;

  protected choose(value: string): void {
    this.reason.set(value as ValueChange.ReasonEnum | '');
    // Words for another reason are not kept for this one.
    if (value !== 'OTHER') {
      this.words.set('');
    }
  }
}
