import {
  ChangeDetectionStrategy,
  Component,
  Directive,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { UiFormField, UiInput, UiSelect } from '../ui';

/** The rates of German VAT, offered first (#526); "19%" and "19,00 %" are 19 %. */
export const RATES = ['19 %', '7 %', '0 %'];

const OTHER = 'other';

// As the backend takes a person's rate (AmountCorrections): up to two digits, a decimal part of up to
// two, the percent sign or not.
const A_RATE = /^\d{1,2}(?:[.,]\d{1,2})?\s?%?$/;

/** Whether a rate as typed is one: blank is none, any number in percent is one, a foreign one too. */
export function isRate(text: string): boolean {
  return !text.trim() || A_RATE.test(text.trim());
}

/** One of German VAT's rates as written in the list, if the text is one. */
function listed(text: string): string | undefined {
  const number = text.replace('%', '').trim().replace(',', '.');
  return RATES.find((rate) => Number(rate.replace('%', '')) === Number(number) && number !== '');
}

/** Keeps the own rate's input out of its form field: the field's label and error belong to the list. */
@Directive({ selector: '[appOwnRate]', providers: [{ provide: UiFormField, useValue: null }] })
class OwnRate {}

/**
 * A VAT rate, chosen (#526, design canvas "Prüfleiste und Beträge", version "v7 Vereinbart"): the
 * three of German VAT, or "Other rate …" with the rate typed beside it, for a foreign invoice's 17 %
 * or 2020's 16 %. Inside a `ui-form-field`, whose label and error are the list's. Gives the rate as
 * text, as a person would print it: "19 %", "17 %", or empty for none.
 */
@Component({
  selector: 'app-rate-input',
  imports: [OwnRate, UiInput, UiSelect],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2' },
  template: `
    <select
      uiSelect
      [attr.data-field]="field()"
      (change)="choose($any($event.target).value)"
      (focus)="focused.emit(true)"
      (blur)="focused.emit(false)"
    >
      @if (none(); as none) {
        <option value="" [selected]="choice() === ''">{{ none }}</option>
      }
      @for (rate of rates; track rate) {
        <option [value]="rate" [selected]="choice() === rate">{{ rate }}</option>
      }
      <option [value]="other" [selected]="choice() === other" i18n>Other rate …</option>
    </select>
    @if (choice() === other) {
      <div appOwnRate class="relative">
        <input
          uiInput
          [attr.data-field]="field() + '-own'"
          class="pr-12 text-right tabular-nums"
          inputmode="decimal"
          maxlength="8"
          aria-label="Other VAT rate in percent"
          i18n-aria-label
          [attr.aria-invalid]="formField?.invalid() || null"
          [attr.aria-describedby]="formField?.describedBy()"
          [value]="own()"
          (input)="typeOwn($any($event.target).value)"
          (focus)="focused.emit(true)"
          (blur)="focused.emit(false)"
        />
        <span
          aria-hidden="true"
          class="pointer-events-none absolute inset-y-0 right-4 flex items-center font-bold text-muted"
          >%</span
        >
      </div>
    }
  `,
})
export class RateInput {
  protected readonly formField = inject(UiFormField, { optional: true });

  /** The rate as it stands: as printed or as a person last gave it; empty for none. */
  readonly value = input.required<string>();
  /** The data-field of the list, for tests and focus; the own rate's is it with "-own". */
  readonly field = input.required<string>();
  /** The label of the option for none; without it none is offered. */
  readonly none = input<string | null>(null);
  /** The rate as text, whenever it changes. */
  readonly changed = output<string>();
  /** Whether one of its controls has focus, for the mark of its place on the page. */
  readonly focused = output<boolean>();

  protected readonly rates = RATES;
  protected readonly other = OTHER;
  protected readonly choice = linkedSignal(() => {
    const value = this.value().trim();
    return value === '' ? '' : (listed(value) ?? OTHER);
  });
  // What the analysis read or the person typed stands in the field: "17" for "17 %".
  protected readonly own = linkedSignal(() =>
    this.choice() === OTHER ? this.value().replace('%', '').trim() : '',
  );

  protected choose(choice: string): void {
    this.choice.set(choice);
    this.changed.emit(choice === OTHER ? this.written(this.own()) : choice);
  }

  protected typeOwn(text: string): void {
    this.own.set(text);
    this.changed.emit(this.written(text));
  }

  private written(own: string): string {
    const rate = own.replace('%', '').trim();
    return rate ? `${rate} %` : '';
  }
}
