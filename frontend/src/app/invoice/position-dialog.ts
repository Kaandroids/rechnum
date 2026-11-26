import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import { ROUND_OVERLAY, UiAlert, UiButton, UiFormField, UiIcon, UiInput, UiSelect } from '../ui';
import { money } from './invoice-format';

/** The parts of a position a person gives in the dialog, as printed texts. */
export interface PositionTexts {
  description: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  discount: string;
  rate: string;
}

export interface PositionDialogData {
  /** The position's number in the list, from 1; none for one being added. */
  number: number | null;
  /** The parts as they stand: read, or changed by a person before; empty for one being added. */
  standing: PositionTexts;
  /** Its amount as it stands, printed or computed, for a position whose quantity or price is not given. */
  amount: string | null;
  /** Whether the invoice's lines are gross, so the unit price and the amount are too. */
  gross: boolean;
  currency: string | undefined;
  locale: string;
  /**
   * Saves the parts that changed, by part; null where a part is not on the document. True once
   * saved, or once saving can no longer help; otherwise what to say in the dialog.
   */
  save: (
    parts: Partial<Record<keyof PositionTexts | 'amount', string | null>>,
  ) => Promise<true | string>;
}

/** German VAT knows three rates (AmountCorrections.RATES). */
const RATES = ['19 %', '7 %', '0 %'];

/**
 * Changes a position, or adds one the analysis did not read (#452, design canvas version 177,
 * "Position bearbeiten"): its description, quantity, unit, unit price, rate and discount; the
 * amount is computed from them, as the analysis computes one the document leaves out (ADR 0052).
 * The discount is not on the canvas: a doubt of a printed one counts too, so it is to correct.
 */
@Component({
  selector: 'app-position-dialog',
  imports: [UiAlert, UiButton, UiFormField, UiIcon, UiInput, UiSelect],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // As the confirmation dialogs: a 16px gutter on small or zoomed screens, scrolling as a whole.
  host: {
    class:
      'flex w-140 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] flex-col overflow-y-auto ' +
      `bg-surface ${ROUND_OVERLAY}`,
  },
  template: `
    <form class="flex flex-col" novalidate (submit)="$event.preventDefault(); submit()">
      <div class="flex items-start gap-3 border-b border-line py-3 pr-3 pl-6">
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id="position-dialog-title" class="font-display text-xl font-extrabold wrap-anywhere">
            {{ title }}
          </h2>
          <p class="text-sm text-muted">
            @if (data.number === null) {
              <ng-container i18n>A position the analysis did not read.</ng-container>
            } @else {
              <ng-container i18n>Change what was read wrongly.</ng-container>
            }
          </p>
        </div>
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
        <ui-form-field
          label="Description"
          i18n-label
          [required]="true"
          [error]="descriptionError()"
        >
          <input
            uiInput
            aria-required="true"
            data-part="description"
            data-initial-focus
            maxlength="500"
            [value]="texts().description"
            (input)="type('description', $any($event.target).value)"
          />
        </ui-form-field>
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <ui-form-field label="Quantity" i18n-label [required]="adding" [error]="quantityError()">
            <input
              uiInput
              [attr.aria-required]="adding || null"
              data-part="quantity"
              inputmode="decimal"
              maxlength="500"
              [value]="texts().quantity"
              (input)="type('quantity', $any($event.target).value)"
            />
          </ui-form-field>
          <ui-form-field label="Unit" i18n-label hint="Such as Stk. or Std." i18n-hint>
            <input
              uiInput
              data-part="unit"
              maxlength="500"
              [value]="texts().unit"
              (input)="type('unit', $any($event.target).value)"
            />
          </ui-form-field>
          <ui-form-field [label]="priceLabel" [required]="adding" [error]="unitPriceError()">
            <input
              uiInput
              [attr.aria-required]="adding || null"
              data-part="unitPrice"
              inputmode="decimal"
              maxlength="500"
              [value]="texts().unitPrice"
              (input)="type('unitPrice', $any($event.target).value)"
            />
          </ui-form-field>
          <ui-form-field label="VAT rate" i18n-label>
            <select uiSelect data-part="rate" (change)="type('rate', $any($event.target).value)">
              @for (rate of rates; track rate) {
                <option [value]="rate" [selected]="texts().rate === rate">
                  {{ rate === '' ? noRate : rate }}
                </option>
              }
            </select>
          </ui-form-field>
          <ui-form-field
            label="Discount"
            i18n-label
            hint="Such as 10 % or 5,00"
            i18n-hint
            [error]="discountError()"
          >
            <input
              uiInput
              data-part="discount"
              maxlength="500"
              [value]="texts().discount"
              (input)="type('discount', $any($event.target).value)"
            />
          </ui-form-field>
        </div>
        <p class="flex items-baseline justify-between gap-3 rounded-md bg-ground px-3.5 py-2.5">
          <span class="text-sm text-muted">{{ amountLabel }}</span>
          <!-- Not live: read out at each keystroke, it would drown what is typed. -->
          <strong class="tabular-nums">{{ amount() ?? '–' }}</strong>
        </p>
      </div>
      <div class="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-3.5">
        <button uiButton="secondary" type="button" (click)="ref.close()" i18n>Cancel</button>
        <button uiButton="primary" type="submit" [attr.aria-disabled]="saving() || null" i18n>
          Save
        </button>
      </div>
    </form>
  `,
})
export class PositionDialog {
  protected readonly data = inject<PositionDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly title =
    this.data.number === null
      ? $localize`Add a position`
      : $localize`Change position ${this.data.number}:number:`;
  // A new position needs its quantity and unit price, for the amount computed from them.
  protected readonly adding = this.data.number === null;
  protected readonly priceLabel = this.data.gross
    ? $localize`Unit price gross`
    : $localize`Unit price net`;
  protected readonly amountLabel = this.data.gross ? $localize`Gross` : $localize`Net`;
  protected readonly noRate = $localize`:no VAT rate on the line:None`;
  // A rate printed otherwise than the three, such as an old 16 %, stays a choice as it stands.
  protected readonly rates = [
    ...RATES,
    ...(this.data.standing.rate && !RATES.includes(this.rate(this.data.standing.rate))
      ? [this.data.standing.rate]
      : []),
    '',
  ];

  protected readonly texts = signal<PositionTexts>({
    ...this.data.standing,
    rate: this.rate(this.data.standing.rate),
  });
  protected readonly checked = signal(false);
  protected readonly saving = signal(false);
  protected readonly failure = signal<string | null>(null);

  private readonly quantity = computed(() => decimal(this.texts().quantity));
  private readonly unitPrice = computed(() => decimal(this.texts().unitPrice));
  private readonly discount = computed(() => discountOf(this.texts().discount));

  protected readonly descriptionError = computed(() =>
    this.checked() && !this.texts().description.trim()
      ? $localize`Please give the description.`
      : null,
  );
  protected readonly quantityError = computed(() =>
    this.checked() && this.wrong('quantity')
      ? $localize`Please give the quantity as a number, such as 3.`
      : null,
  );
  protected readonly unitPriceError = computed(() =>
    this.checked() && this.wrong('unitPrice')
      ? $localize`Please give the unit price as a number, such as 58,90.`
      : null,
  );

  protected readonly discountError = computed(() =>
    this.checked() && this.texts().discount.trim() && !this.discount()
      ? $localize`Please give the discount as a percent or an amount, such as 10 % or 5,00.`
      : null,
  );

  // Quantity times unit price, less the discount, as the analysis computes it (PositionNormalisation).
  private readonly computedAmount = computed(() => {
    const quantity = this.quantity();
    const price = this.unitPrice();
    const discount = this.discount();
    if (quantity === null || price === null || (this.texts().discount.trim() && !discount)) {
      return null;
    }
    const gross = quantity * price;
    const less = !discount
      ? 0
      : discount.percent
        ? (gross * discount.value) / 100
        : Math.abs(discount.value);
    return Math.round((gross - less) * 100) / 100;
  });

  /** The amount computed; as it stands while neither quantity nor unit price is given. */
  protected readonly amount = computed(() => {
    const amount = this.computedAmount();
    if (amount !== null) {
      return money(amount, this.data.currency, this.data.locale);
    }
    return this.texts().quantity.trim() || this.texts().unitPrice.trim() ? null : this.data.amount;
  });

  protected type(part: keyof PositionTexts, text: string): void {
    this.texts.update((texts) => ({ ...texts, [part]: text }));
  }

  protected async submit(): Promise<void> {
    if (this.saving()) {
      return;
    }
    this.checked.set(true);
    const invalid = this.descriptionError()
      ? 'description'
      : this.quantityError()
        ? 'quantity'
        : this.unitPriceError()
          ? 'unitPrice'
          : this.discountError()
            ? 'discount'
            : null;
    if (invalid) {
      this.host.nativeElement.querySelector<HTMLElement>(`[data-part="${invalid}"]`)?.focus();
      return;
    }
    this.saving.set(true);
    this.failure.set(null);
    const outcome = await this.data.save(this.changes());
    this.saving.set(false);
    if (outcome === true) {
      this.ref.close();
    } else {
      this.failure.set(outcome);
    }
  }

  // A number where one is needed: both quantity and unit price for a new position, for the amount
  // computed from them; either given asks for the other too.
  private wrong(part: 'quantity' | 'unitPrice'): boolean {
    const texts = this.texts();
    const given = texts[part].trim() !== '';
    const other = texts[part === 'quantity' ? 'unitPrice' : 'quantity'].trim() !== '';
    if (!given) {
      return this.data.number === null || other;
    }
    return decimal(texts[part]) === null;
  }

  // What changed, by part. A new quantity, unit price or discount takes the amount from them, where
  // it can be computed: a printed one would no longer belong to the line.
  private changes(): Partial<Record<keyof PositionTexts | 'amount', string | null>> {
    const texts = this.texts();
    const standing = { ...this.data.standing, rate: this.rate(this.data.standing.rate) };
    const changes: Partial<Record<keyof PositionTexts | 'amount', string | null>> = {};
    for (const part of [
      'description',
      'quantity',
      'unit',
      'unitPrice',
      'discount',
      'rate',
    ] as const) {
      const text = texts[part].trim();
      if (text !== standing[part].trim()) {
        changes[part] = text || null;
      }
    }
    if (
      this.data.number !== null &&
      this.data.amount !== null &&
      this.computedAmount() !== null &&
      ('quantity' in changes || 'unitPrice' in changes || 'discount' in changes)
    ) {
      changes.amount = null;
    }
    return changes;
  }

  // A printed rate as one of the choices: "19%" and "19,00 %" are 19 %.
  private rate(printed: string): string {
    const number = decimal(printed.replace('%', ''));
    const choice = RATES.find((rate) => decimal(rate.replace('%', '')) === number);
    return number !== null && choice ? choice : printed;
  }
}

/**
 * A number as a person types it, in German or English: "2,5", "1.234,50", "1,234.50", "58.90 €".
 * Null for anything else, or nothing.
 */
export function decimal(text: string): number | null {
  const plain = text.replace(/[\s\u00a0\u202f\u20ac]/g, '');
  // "1.234" or "1,234" is a thousand in one language and a fraction in the other: the analysis
  // doubts it whoever typed it (PrintedNumbers), so it is asked for plainly.
  if (!/^-?[\d.,]+$/.test(plain) || !/\d/.test(plain) || /^-?\d{1,3}[.,]\d{3}$/.test(plain)) {
    return null;
  }
  const comma = plain.lastIndexOf(',');
  const point = plain.lastIndexOf('.');
  // The last separator is the decimal one, unless points group thousands ("1.234.567").
  const german = comma > point || (comma < 0 && /^-?\d{1,3}(\.\d{3})+$/.test(plain));
  const normal = german ? plain.replace(/\./g, '').replace(',', '.') : plain.replace(/,/g, '');
  const number = Number(normal);
  return Number.isFinite(number) ? number : null;
}

/** A discount as a person types it: a percent ("10 %") or an amount off ("5,00"). */
function discountOf(text: string): { percent: boolean; value: number } | null {
  const percent = text.includes('%');
  const value = decimal(text.replace('%', ''));
  return value === null ? null : { percent, value };
}
