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

// As the backend takes a person's rate (PrintedAmounts.isRate): up to two digits, a decimal part of
// up to two, the percent sign or not.
const A_RATE = /^\d{1,2}(?:[.,]\d{1,2})? ?%?$/;

/** Whether a rate as typed is one: blank is none, any number in percent is one, a foreign one too. */
export function isRate(text: string): boolean {
  return !plain(text) || A_RATE.test(plain(text));
}

/** What a rate typed beside the list that is none is told, wherever it is typed. */
export const rateError = () => $localize`Please give the rate in percent, such as 17 or 5,5.`;

/** The rate as a number, if the text is one: "19%", "19,00 %" and "19" are 19. */
function percent(text: string): number | null {
  const number = plain(text).replaceAll('%', '').trim().replace(',', '.');
  return number && A_RATE.test(plain(text)) ? Number(number) : null;
}

/** One of German VAT's rates as written in the list, if the text is one: "19%" is "19 %". */
export function listedRate(text: string): string | undefined {
  const number = percent(text);
  return number === null ? undefined : RATES.find((rate) => percent(rate) === number);
}

/** Whether two texts are the same rate, however written: an unchanged rate is no change. */
export function sameRate(a: string, b: string): boolean {
  const [x, y] = [percent(a), percent(b)];
  return x !== null && y !== null ? x === y : plain(a) === plain(b);
}

// Spaces of any kind as one plain space, as a person or the document writes them.
function plain(text: string): string {
  return text.replace(/[\s\u00a0\u202f]+/g, ' ').trim();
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
      <option value="" [selected]="choice() === ''">{{ none() }}</option>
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
          [attr.aria-label]="ownLabel()"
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
  /**
   * The label of the option for none, such as "not on the document"; empty where the list is too
   * narrow for words, as a field left empty shows.
   */
  readonly none = input.required<string>();
  /** The rate as text, whenever it changes. */
  readonly changed = output<string>();
  /** Whether one of its controls has focus, for the mark of its place on the page. */
  readonly focused = output<boolean>();

  protected readonly rates = RATES;
  protected readonly other = OTHER;
  // The rate typed beside the list, as last given: the value it comes back as is the person's typing,
  // not a choice, so "7" on the way to "7,5", or a field emptied, keeps the field and its focus.
  private typed: string | null = null;
  protected readonly choice = linkedSignal<string, string>({
    source: this.value,
    computation: (value, previous) =>
      previous?.value === OTHER && value === this.typed
        ? OTHER
        : !plain(value)
          ? ''
          : (listedRate(value) ?? OTHER),
  });
  // What the analysis read or the person typed stands in the field: "17" for "17 %".
  protected readonly own = linkedSignal(() =>
    this.choice() === OTHER ? plain(this.value()).replaceAll('%', '').trim() : '',
  );
  // Named with its field, as each rate of an invoice has one: "Rate 1: VAT rate, other rate in percent".
  protected readonly ownLabel = () =>
    this.formField
      ? $localize`${this.formField.label()}:field:, other rate in percent`
      : $localize`Other VAT rate in percent`;

  protected choose(choice: string): void {
    this.choice.set(choice);
    this.changed.emit(choice === OTHER ? this.give(this.own()) : choice);
  }

  protected typeOwn(text: string): void {
    this.own.set(text);
    this.changed.emit(this.give(text));
  }

  // As a person would print it, its own percent signs left out for the one it gets.
  private give(own: string): string {
    const rate = own.replaceAll('%', '').trim();
    this.typed = rate ? `${rate} %` : '';
    return this.typed;
  }
}
