import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  Signal,
  signal,
} from '@angular/core';
import { AccountChoice, ChartAccount, ValueChange } from '../api';
import { ChangeReason } from './change-reason';
import { UiAlert, UiAmount, UiAmountField, UiButton, UiFormField, UiInput, UiSelect } from '../ui';
import { money } from './invoice-format';
import { amountNumber, currencySign, inCurrency } from './invoice-values';
import { BOOKING_KEYS, keyLabel } from './position-accounts';
import { isRate, listedRate, RateInput, rateError } from './rate-input';

/** The most accounts a search shows: more say to type more. */
const MOST_FOUND = 8;
/** The analysis's nearest proposals offered first; the others are a search away. */
const MOST_PROPOSED = 5;

/** The parts of a position a person gives in the dialog, as printed texts. */
export interface PositionTexts {
  description: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  discount: string;
  rate: string;
}

/** Why a position is changed: a reason, and the person's own words with "Other reason" only. */
export interface Why {
  reason?: ValueChange.ReasonEnum;
  reasonText?: string;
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
  /** The position's account and booking key (ADR 0053); none while the invoice's positions get none. */
  account?: PositionAccountData;
  /**
   * Saves the parts that changed, by part; null where a part is not on the document; and the account
   * and key a person chose, null where they stand. True once saved, or once saving can no longer
   * help; otherwise what to say in the dialog.
   */
  save: (
    parts: Partial<Record<keyof PositionTexts | 'amount', string | null>>,
    choice: AccountChoice | null,
    why: Why,
  ) => Promise<true | string>;
  /** Hands over whether the dialog holds something unsaved, for the window's head to ask first. */
  watch?: (dirty: () => boolean) => void;
}

export interface PositionAccountData {
  /** As it stands; null for none yet. */
  number: string | null;
  /** As it stands; null for none, as on an automatic account. */
  key: string | null;
  /**
   * The analysis's proposals, the nearest first, and the accounts a person chose for a similar
   * position before; similarity null where none is compared.
   */
  candidates: {
    number: string;
    name: string | null;
    similarity: number | null;
    earlier: boolean;
  }[];
  /** What an earlier choice says, of the supplier or the customer. */
  earlierNote: string;
  /** The accounts of the chart in use, to search, also once they load; null until then, or when they could not be. */
  chart: Signal<ReadonlyMap<string, ChartAccount> | null>;
}

/** Units German invoices print most, as they print them. */
const UNITS = ['Stk.', 'Std.', 'Tag', 'Monat', 'm', 'm²', 'm³', 'lfm', 'kg', 't', 'l', 'Pausch.'];

/**
 * Changes a position, or adds one the analysis did not read (#452, design canvas version 177,
 * "Position bearbeiten"): its description, quantity, unit, unit price, rate and discount; the
 * amount is computed from them, as the analysis computes one the document leaves out (ADR 0052).
 * The discount is not on the canvas: a doubt of a printed one counts too, so it is to correct.
 */
@Component({
  selector: 'app-position-dialog',
  imports: [
    ChangeReason,
    RateInput,
    UiAlert,
    UiAmount,
    UiAmountField,
    UiButton,
    UiFormField,
    UiInput,
    UiSelect,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Fills the invoice window's dialog in place of the values column (#507): the fields scroll
  // between the head and the buttons.
  // On a short screen it scrolls as a whole, so the fields are not left a sliver.
  host: { class: 'flex flex-1 flex-col bg-surface [@media(min-height:32rem)]:min-h-0' },
  template: `
    <form
      class="flex flex-1 flex-col [@media(min-height:32rem)]:min-h-0"
      novalidate
      (submit)="$event.preventDefault(); submit()"
    >
      <div class="flex shrink-0 items-start gap-3 border-b border-line py-3 pr-3 pl-6">
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 id="position-dialog-title" class="font-display text-xl font-extrabold wrap-anywhere">
            {{ title }}
          </h3>
          <p class="text-sm text-muted">
            @if (data.number === null) {
              <ng-container i18n>A position the analysis did not read.</ng-container>
            } @else {
              <ng-container i18n>Change what was read wrongly.</ng-container>
            }
          </p>
        </div>
        <!-- No close button of its own: "Cancel" below and Esc close it, as in the edit dialog. -->
      </div>
      <div
        class="relative flex flex-1 flex-col gap-4 px-6 py-5 [@media(min-height:32rem)]:min-h-0 [@media(min-height:32rem)]:overflow-y-auto"
      >
        @if (failure(); as failure) {
          <ui-alert>{{ failure }}</ui-alert>
        }
        <!-- Each part a card, as in the invoice's edit dialogs (design canvas "Position
             bearbeiten"): the line, its price, its account. -->
        <div
          role="group"
          aria-labelledby="card-line"
          class="flex flex-col gap-3 rounded-lg border border-line p-3"
        >
          <h4 id="card-line" class="flex min-h-7 items-center text-sm font-extrabold" i18n>
            Position
          </h4>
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
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ui-form-field
              label="Quantity"
              i18n-label
              [required]="adding"
              [error]="quantityError()"
            >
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
            <ui-form-field label="Unit" i18n-label>
              <!-- Typed as printed, as any value a person corrects; the common ones offered. -->
              <input
                uiInput
                data-part="unit"
                list="position-units"
                maxlength="500"
                [value]="texts().unit"
                (input)="type('unit', $any($event.target).value)"
              />
              <datalist id="position-units">
                @for (unit of units; track unit) {
                  <option [value]="unit"></option>
                }
              </datalist>
            </ui-form-field>
          </div>
        </div>
        <div
          role="group"
          aria-labelledby="card-price"
          class="flex flex-col gap-3 rounded-lg border border-line p-3"
        >
          <h4 id="card-price" class="flex min-h-7 items-center text-sm font-extrabold" i18n>
            Price
          </h4>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ui-form-field
              [label]="priceLabel"
              [heard]="inCurrency"
              [required]="adding"
              [error]="unitPriceError()"
            >
              <!-- A number in the invoice's currency, shown beside it (#527). -->
              <ui-amount [unit]="currencySign">
                <input
                  uiInput
                  uiAmount
                  [attr.aria-required]="adding || null"
                  data-part="unitPrice"
                  [value]="texts().unitPrice"
                  (input)="type('unitPrice', $any($event.target).value)"
                />
              </ui-amount>
            </ui-form-field>
            <ui-form-field label="VAT rate" i18n-label [error]="rateError()">
              <app-rate-input
                field="position-rate"
                [value]="texts().rate"
                [none]="noRate"
                (changed)="type('rate', $event)"
              />
            </ui-form-field>
            <!-- A percent of the line, or an amount off it, as the analysis takes a printed one. The
               kind beside the number, at the height of its input (below the label's line). -->
            <div class="flex items-start gap-2">
              <ui-form-field class="flex-1" label="Discount" i18n-label [error]="discountError()">
                <input
                  uiInput
                  data-part="discount"
                  inputmode="decimal"
                  maxlength="500"
                  [value]="texts().discount"
                  (input)="type('discount', $any($event.target).value)"
                />
              </ui-form-field>
              <select
                uiSelect
                class="mt-7 w-24!"
                data-part="discountKind"
                aria-label="Discount as"
                i18n-aria-label
                (change)="discountKind.set($any($event.target).value)"
              >
                <option value="%" [selected]="discountKind() === '%'">%</option>
                <option value="amount" [selected]="discountKind() === 'amount'">
                  {{ currencySign }}
                </option>
              </select>
            </div>
          </div>
          <!-- Net, VAT and gross together, whichever the document prints the lines in: what a person
               compares with it. Not live: read out at each keystroke, it would drown what is typed. -->
          @if (totals(); as totals) {
            <!-- Side by side where there is room, each amount on a line of its own where not. -->
            <dl
              class="flex flex-wrap justify-between gap-x-4 gap-y-2 rounded-md bg-ground px-3.5 py-2.5"
              data-part="totals"
            >
              <div class="flex flex-col">
                <dt class="text-xs text-muted" i18n>Net</dt>
                <dd class="font-bold tabular-nums">{{ totals.net }}</dd>
              </div>
              <div class="flex flex-col">
                <dt class="text-xs text-muted" i18n>VAT {{ totals.rate }}</dt>
                <dd class="font-bold tabular-nums">{{ totals.tax }}</dd>
              </div>
              <div class="flex flex-col">
                <dt class="text-xs text-muted" i18n>Gross</dt>
                <dd class="font-extrabold tabular-nums">{{ totals.gross }}</dd>
              </div>
            </dl>
          } @else {
            <p class="flex items-baseline justify-between gap-3 rounded-md bg-ground px-3.5 py-2.5">
              <span class="text-sm text-muted">{{ amountLabel }}</span>
              <strong class="tabular-nums">{{ amount() ?? '–' }}</strong>
            </p>
          }
        </div>
        @if (data.account) {
          <div class="flex flex-col gap-3 rounded-lg border border-line p-3">
            <!-- The analysis's proposals first, then any account of the chart in use (design canvas
               version 191, "Position bearbeiten"). Native radios: arrows move among them. -->
            <fieldset class="flex min-w-0 flex-col gap-2">
              <legend class="mb-1.5 flex min-h-7 items-center text-sm font-extrabold" i18n>
                Account
              </legend>
              @if (proposals().length > 0) {
                <p
                  id="proposals-label"
                  class="font-mono text-xs tracking-wider text-muted uppercase"
                  i18n
                >
                  Proposals
                </p>
                <div
                  role="radiogroup"
                  aria-labelledby="proposals-label"
                  class="flex flex-col gap-1.5"
                >
                  @for (candidate of proposals(); track candidate.number) {
                    <label
                      class="flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 has-focus-visible:outline-2 has-focus-visible:outline-accent"
                      [class.border-ink]="account() === candidate.number"
                      [class.border-subtle]="account() !== candidate.number"
                    >
                      <input
                        type="radio"
                        name="proposed-account"
                        class="accent-ink"
                        [value]="candidate.number"
                        [checked]="account() === candidate.number"
                        (change)="choose(candidate.number)"
                      />
                      <span class="font-mono font-medium">{{ candidate.number }}</span>
                      <!-- The note under the name, so a narrow row leaves the name its width. -->
                      <span class="flex min-w-0 flex-1 flex-col">
                        <span class="text-sm font-semibold wrap-anywhere">{{
                          candidate.name ?? ''
                        }}</span>
                        @if (candidate.earlier) {
                          <span class="text-xs font-semibold text-muted">{{
                            data.account.earlierNote
                          }}</span>
                        }
                      </span>
                      @if (candidate.similarity !== null) {
                        <span class="font-mono text-xs text-muted tabular-nums">
                          <span class="sr-only" i18n>similarity</span> {{ candidate.similarity }} %
                        </span>
                      }
                    </label>
                  }
                </div>
              }
              @if (data.account.chart()) {
                <ui-form-field label="Another account" i18n-label>
                  <input
                    uiInput
                    data-part="search"
                    maxlength="100"
                    placeholder="Number or name, such as 4930 or Büro"
                    i18n-placeholder
                    [value]="query()"
                    (input)="query.set($any($event.target).value)"
                  />
                </ui-form-field>
                <!-- Always there, its words changing: so what a search finds is read out. -->
                <p class="text-sm text-muted" aria-live="polite">{{ searchNote() }}</p>
                @if (query().trim()) {
                  @if (found().length > 0) {
                    <div
                      role="radiogroup"
                      aria-label="Accounts of your chart"
                      i18n-aria-label
                      class="flex flex-col gap-1.5"
                    >
                      @for (each of found(); track each.number) {
                        <label
                          class="flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 has-focus-visible:outline-2 has-focus-visible:outline-accent"
                          [class.border-ink]="account() === each.number"
                          [class.border-subtle]="account() !== each.number"
                        >
                          <input
                            type="radio"
                            name="chart-account"
                            class="accent-ink"
                            [value]="each.number"
                            [checked]="account() === each.number"
                            (change)="choose(each.number)"
                          />
                          <span class="font-mono font-medium">{{ each.number }}</span>
                          <span class="min-w-0 flex-1 text-sm font-semibold wrap-anywhere">{{
                            each.name
                          }}</span>
                        </label>
                      }
                    </div>
                  }
                }
              }
              <p class="text-sm text-muted" aria-live="polite">{{ accountHint() }}</p>
            </fieldset>
            <ui-form-field label="Booking key" i18n-label [hint]="keyHint()">
              <select
                uiSelect
                data-part="key"
                [disabled]="automatic() || !account()"
                (change)="key.set($any($event.target).value)"
              >
                <option value="" [selected]="key() === ''" i18n>No key</option>
                @for (option of keys; track option.key) {
                  <option [value]="option.key" [selected]="key() === option.key">
                    {{ option.label }}
                  </option>
                }
              </select>
            </ui-form-field>
          </div>
        }
      </div>
      <!-- Why, fixed beside the buttons, as in the invoice's edit dialogs. -->
      <div
        class="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-6 py-3.5"
      >
        <app-change-reason
          [(reason)]="reason"
          [(words)]="reasonWords"
          [error]="reasonError()"
          (reasonChange)="reasonError.set(null)"
        />
        <!-- The buttons together: where the bar wraps, they go to the next line as one. -->
        <div class="ml-auto flex gap-2">
          <button uiButton="secondary" type="button" (click)="ref.close()" i18n>Cancel</button>
          <button uiButton="primary" type="submit" [attr.aria-disabled]="saving() || null" i18n>
            Save
          </button>
        </div>
      </div>
    </form>
  `,
})
export class PositionDialog {
  protected readonly data = inject<PositionDialogData>(DIALOG_DATA);
  /** Why the position is changed, as for a group's values; none given at first. */
  protected readonly reason = signal<ValueChange.ReasonEnum | ''>('');
  protected readonly reasonWords = signal('');
  protected readonly reasonError = signal<string | null>(null);

  constructor() {
    this.data.watch?.(
      () =>
        Object.keys(this.changes()).length > 0 ||
        this.choice() !== null ||
        this.reason() !== '' ||
        this.reasonWords().trim() !== '',
    );
  }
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
  protected readonly units = UNITS;
  protected readonly noRate = $localize`:no VAT rate on the line:None`;

  protected readonly texts = signal<PositionTexts>(this.standing());
  protected readonly checked = signal(false);
  protected readonly saving = signal(false);

  /** The account chosen in the dialog; as it stands to begin with. */
  protected readonly account = signal(this.data.account?.number ?? null);
  /** The booking key chosen, '' for none; as it stands to begin with. */
  protected readonly key = signal(this.data.account?.key ?? '');
  protected readonly query = signal('');
  // A key rechnum does not name stays a choice as it stands.
  protected readonly keys = [
    ...BOOKING_KEYS.map(({ key }) => ({ key, label: keyLabel(key) })),
    ...(this.data.account?.key && !BOOKING_KEYS.some(({ key }) => key === this.data.account?.key)
      ? [{ key: this.data.account.key, label: this.data.account.key }]
      : []),
  ];
  /** An automatic account computes its tax itself: it takes no key (ADR 0053). */
  protected readonly automatic = computed(() => {
    const number = this.account();
    return !!number && !!this.data.account?.chart()?.get(number)?.automatic;
  });
  /**
   * The nearest proposals, and the account as it stands where it is none of them, as when the
   * analysis chose outside them or a person chose it: so it shows as chosen.
   */
  protected readonly proposals = computed(() => {
    const standing = this.data.account;
    if (!standing) {
      return [];
    }
    // A person's earlier choices first, whatever their similarity: how the organization books such a position.
    const nearest = [
      ...standing.candidates.filter((each) => each.earlier),
      ...standing.candidates.filter((each) => !each.earlier).slice(0, MOST_PROPOSED),
    ].map(({ number, name, similarity, earlier }) => ({
      number,
      name,
      similarity,
      earlier,
    }));
    const current = standing.number;
    return current && !nearest.some((each) => each.number === current)
      ? [
          {
            number: current,
            name: standing.chart()?.get(current)?.name ?? null,
            similarity:
              standing.candidates.find((each) => each.number === current)?.similarity ?? null,
            earlier: false,
          },
          ...nearest,
        ]
      : nearest;
  });

  /** Accounts of the chart in use the organization uses, by number first, then by name. */
  // Every account that fits the search, the proposals left out: each account is offered once.
  private readonly matches = computed(() => {
    const query = this.query().trim().toLowerCase();
    const chart = this.data.account?.chart();
    if (!query || !chart) {
      return [];
    }
    const proposed = new Set(this.proposals().map((each) => each.number));
    const usable = [...chart.values()].filter(
      (account) => !account.unused && !proposed.has(account.number),
    );
    return [
      ...usable.filter((account) => account.number.startsWith(query)),
      ...usable.filter(
        (account) =>
          !account.number.startsWith(query) && account.name.toLowerCase().includes(query),
      ),
    ];
  });
  protected readonly found = computed(() => this.matches().slice(0, MOST_FOUND));
  /** What the search found, said in words: so it is read out, and a list cut short says so. */
  protected readonly searchNote = computed(() => {
    const query = this.query().trim();
    const count = this.matches().length;
    if (!query) {
      return '';
    }
    if (count === 0) {
      return $localize`No other account of your chart fits “${query}:query:”.`;
    }
    if (count > MOST_FOUND) {
      return $localize`${count}:count: accounts fit, the first ${MOST_FOUND}:most: shown: please search more precisely.`;
    }
    return count === 1 ? $localize`1 account fits.` : $localize`${count}:count: accounts fit.`;
  });
  /** Said only while no account is chosen: one chosen shows as chosen in its list. */
  protected readonly accountHint = computed(() =>
    this.account()
      ? ''
      : $localize`Without a choice, the analysis proposes an account once the position is saved.`,
  );
  /** Said where the key cannot be chosen or is missing; a key set needs no words beside it. */
  protected readonly keyHint = computed(() =>
    !this.account()
      ? $localize`Choose the account first: the key goes with it.`
      : this.automatic()
        ? $localize`The account computes the input tax itself: it takes no key.`
        : this.key()
          ? undefined
          : $localize`No key is set: please choose one, unless the position owes no tax.`,
  );
  protected readonly failure = signal<string | null>(null);

  private readonly quantity = computed(() => decimal(this.texts().quantity));
  private readonly unitPrice = computed(() => decimal(this.texts().unitPrice));
  /** A percent of the line, or an amount off it; a new one is a percent, as most are. */
  protected readonly discountKind = signal<'%' | 'amount'>(
    this.data.standing.discount && !this.data.standing.discount.includes('%') ? 'amount' : '%',
  );
  protected readonly inCurrency = inCurrency(this.data.currency ?? 'EUR');
  protected readonly currencySign = currencySign(this.data.currency ?? 'EUR');
  // As the analysis reads a printed one: "10 %", or "5,00" off.
  private readonly discountText = computed(() => {
    const number = this.texts().discount.trim();
    return !number ? '' : this.discountKind() === '%' ? `${number} %` : number;
  });
  private readonly discount = computed(() => discountOf(this.discountText()));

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

  // Any rate in percent, a foreign one too (#526): what is none the backend refuses. Only a rate
  // given now: one read otherwise, "19% MwSt.", is not sent unless changed, and stops nothing.
  protected readonly rateError = computed(() =>
    this.checked() &&
    this.texts().rate.trim() !== this.rate(this.data.standing.rate).trim() &&
    !isRate(this.texts().rate)
      ? rateError()
      : null,
  );

  protected readonly discountError = computed(() =>
    this.checked() && this.discountText() && !this.discount()
      ? $localize`Please give the discount as a number, such as 10 or 5,00.`
      : null,
  );

  // Quantity times unit price, less the discount, as the analysis computes it (PositionNormalisation).
  private readonly computedAmount = computed(() => {
    const quantity = this.quantity();
    const price = this.unitPrice();
    const discount = this.discount();
    if (quantity === null || price === null || (this.discountText() && !discount)) {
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

  /**
   * The line's net, VAT and gross, from the amount as given and its rate: the gross from the net
   * on lines printed net, the net from the gross on lines printed gross. None without both.
   */
  protected readonly totals = computed(() => {
    const given =
      this.computedAmount() ??
      (this.texts().quantity.trim() || this.texts().unitPrice.trim()
        ? null
        : decimal(amountNumber(this.data.amount ?? '')));
    const rate = decimal(this.texts().rate.replace(/%/g, ''));
    if (given === null || rate === null) {
      return null;
    }
    const net = this.data.gross ? given / (1 + rate / 100) : given;
    const gross = this.data.gross ? given : net * (1 + rate / 100);
    const shown = (value: number) =>
      money(Math.round(value * 100) / 100, this.data.currency, this.data.locale);
    return {
      net: shown(net),
      tax: shown(gross - net),
      gross: shown(gross),
      rate: new Intl.NumberFormat(this.data.locale, {
        style: 'percent',
        maximumFractionDigits: 2,
      }).format(rate / 100),
    };
  });

  protected choose(number: string): void {
    this.account.set(number);
    if (this.data.account?.chart()?.get(number)?.automatic) {
      this.key.set('');
    }
  }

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
    if (this.rateError()) {
      this.host.nativeElement
        .querySelector<HTMLElement>('[data-field="position-rate-own"]')
        ?.focus();
      return;
    }
    const words = this.reasonWords().trim();
    if (this.reason() === 'OTHER' && !words) {
      this.reasonError.set($localize`Please describe the reason in your own words.`);
      this.host.nativeElement.querySelector<HTMLElement>('[data-field="reason-words"]')?.focus();
      return;
    }
    this.saving.set(true);
    this.failure.set(null);
    const outcome = await this.data.save(this.changes(), this.choice(), {
      reason: this.reason() || undefined,
      reasonText: this.reason() === 'OTHER' ? words : undefined,
    });
    this.saving.set(false);
    if (outcome === true) {
      this.ref.close();
    } else {
      this.failure.set(outcome);
    }
  }

  // The account and key, once either is other than it stands; none without an account chosen.
  private choice(): AccountChoice | null {
    const account = this.account();
    const standing = this.data.account;
    if (!account || !standing) {
      return null;
    }
    const key = this.automatic() ? '' : this.key();
    if (account === standing.number && key === (standing.key ?? '')) {
      return null;
    }
    return { account, bookingKey: key || null };
  }

  /**
   * The parts as they stand, as the form shows them: the unit price as a number in the invoice's
   * currency (#527), the discount's number alone (its kind is chosen beside it), the rate as listed.
   */
  private standing(): PositionTexts {
    const standing = this.data.standing;
    return {
      ...standing,
      unitPrice: amountNumber(standing.unitPrice),
      rate: this.rate(standing.rate),
      discount: amountNumber(standing.discount.replace(/%/g, '')),
    };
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
    // As it stands it is not sent, so it stops nothing, however it was printed.
    if (texts[part].trim() === this.standing()[part].trim()) {
      return false;
    }
    return decimal(texts[part]) === null;
  }

  // What changed, by part. A new quantity, unit price or discount takes the amount from them, where
  // it can be computed: a printed one would no longer belong to the line.
  private changes(): Partial<Record<keyof PositionTexts | 'amount', string | null>> {
    const texts = this.texts();
    const standing = this.standing();
    const changes: Partial<Record<keyof PositionTexts | 'amount', string | null>> = {};
    for (const part of ['description', 'quantity', 'unit', 'unitPrice', 'rate'] as const) {
      const text = texts[part].trim();
      if (text !== standing[part].trim()) {
        changes[part] = text || null;
      }
    }
    // "10%" as printed and "10 %" as given are the same discount.
    const printed = this.data.standing.discount;
    const before = discountOf(amountNumber(printed));
    const after = this.discount();
    if (
      this.discountText() !== printed.trim() &&
      (before?.percent !== after?.percent || before?.value !== after?.value)
    ) {
      changes.discount = this.discountText() || null;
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
    return listedRate(printed) ?? printed;
  }
}

/**
 * A number as a person types it, in German or English: "2,5", "1.234,50", "1,234.50", "58.90 €".
 * Null for anything else, or nothing.
 */
export function decimal(text: string): number | null {
  // A number alone: an amount's currency is the invoice's, shown beside it (#527).
  const plain = text.replace(/[\s\u00a0\u202f]/g, '');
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
