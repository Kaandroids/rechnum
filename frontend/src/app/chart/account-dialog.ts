import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import { ChartAccount } from '../api';
import { ROUND_OVERLAY, UiAlert, UiButton, UiFormField, UiIcon, UiInput, UiTextarea } from '../ui';
import { CATEGORIES, categoryInvoices, categoryLabel } from './chart-format';

/** What the dialog gives to save: the account's texts, and its number for a new one. */
export interface AccountTextsGiven {
  number: string;
  name: string;
  category: string;
  description: string;
  fitsFor: string[];
  notFor: string[];
}

export interface AccountDialogData {
  /** The account changed; none for an account of the copy's own being added. */
  account: ChartAccount | null;
  /** The copy it is in, for the subtitle of a new one. */
  chart: string;
  /** Saves the account; true once saved, otherwise what to say in the dialog. */
  save: (texts: AccountTextsGiven) => Promise<true | string>;
}

/**
 * An account of a copy in a dialog (#457, design canvas version 182): what the analysis reads of it to find it, its
 * name, category, description and examples. Whether it is automatic is the standard's and only shown (ADR 0055).
 */
@Component({
  selector: 'app-account-dialog',
  imports: [UiAlert, UiButton, UiFormField, UiIcon, UiInput, UiTextarea],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex w-160 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] flex-col overflow-y-auto ' +
      `bg-surface ${ROUND_OVERLAY}`,
  },
  template: `
    <form class="flex flex-col" novalidate (submit)="$event.preventDefault(); submit()">
      <div class="flex items-start gap-3 border-b border-line py-3 pr-3 pl-6">
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id="account-dialog-title" class="font-display text-xl font-extrabold wrap-anywhere">
            {{ title }}
          </h2>
          <p class="text-sm text-muted">{{ subtitle }}</p>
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
        <div class="grid gap-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
          <ui-form-field
            label="Account number"
            i18n-label
            [required]="adding"
            [error]="numberError()"
          >
            <input
              uiInput
              data-field="number"
              class="font-mono"
              inputmode="numeric"
              maxlength="4"
              [attr.aria-required]="adding || null"
              [readOnly]="!adding"
              [value]="number()"
              (input)="number.set($any($event.target).value)"
            />
          </ui-form-field>
          <ui-form-field label="Name" i18n-label [required]="true" [error]="nameError()">
            <input
              uiInput
              data-field="name"
              data-initial-focus
              aria-required="true"
              maxlength="200"
              [value]="name()"
              (input)="name.set($any($event.target).value)"
            />
          </ui-form-field>
        </div>
        <fieldset class="flex flex-col gap-2">
          <legend class="mb-2 text-sm font-semibold" i18n>Category</legend>
          <div class="flex flex-wrap gap-2">
            @for (code of categories; track code) {
              <label
                class="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm font-semibold"
                [class.border-ink]="category() === code"
                [class.border-line]="category() !== code"
              >
                <input
                  type="radio"
                  name="category"
                  class="size-4 accent-ink"
                  [attr.data-category]="code"
                  [checked]="category() === code"
                  (change)="category.set(code)"
                />
                {{ categoryLabel(code) }}
              </label>
            }
          </div>
          <span class="text-sm text-muted" i18n>
            Applies {{ invoices() }}. The categories are rechnum's; the analysis looks for a
            position's account in the fitting one first.
          </span>
        </fieldset>
        <ui-form-field
          label="What the account is for"
          i18n-label
          hint="The analysis reads this to find the account for a position. Say what it is not to be mixed up with, too."
          i18n-hint
          [required]="true"
          [error]="descriptionError()"
        >
          <textarea
            uiTextarea
            data-field="description"
            aria-required="true"
            rows="3"
            maxlength="2000"
            [value]="description()"
            (input)="description.set($any($event.target).value)"
          ></textarea>
        </ui-form-field>
        <ui-form-field
          label="Fits for"
          i18n-label
          hint="One example a line."
          i18n-hint
          [error]="examplesError(fitsFor())"
        >
          <textarea
            uiTextarea
            data-field="fits-for"
            rows="3"
            [value]="fitsFor()"
            (input)="fitsFor.set($any($event.target).value)"
          ></textarea>
        </ui-form-field>
        <ui-form-field
          label="Does not fit for"
          i18n-label
          hint="One example a line, with the right account in brackets, such as „Printer (0420)“."
          i18n-hint
          [error]="examplesError(notFor())"
        >
          <textarea
            uiTextarea
            data-field="not-for"
            rows="3"
            [value]="notFor()"
            (input)="notFor.set($any($event.target).value)"
          ></textarea>
        </ui-form-field>
        <p class="flex gap-2 rounded-md bg-ground px-3 py-2.5 text-sm">
          <span class="font-semibold whitespace-nowrap" i18n>Automatic account:</span>
          <span class="text-muted">{{ automatic }}</span>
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
export class AccountDialog {
  protected readonly data = inject<AccountDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly categories = CATEGORIES;
  protected readonly categoryLabel = categoryLabel;
  protected readonly adding = this.data.account === null;
  protected readonly title = this.data.account
    ? `${this.data.account.number} ${this.data.account.name}`
    : $localize`Add an account`;
  protected readonly subtitle = !this.data.account
    ? $localize`An account of your own in ${this.data.chart}:chart:.`
    : this.data.account.own
      ? $localize`An account of your own.`
      : this.data.account.changed
        ? $localize`From the standard, changed by you.`
        : $localize`From the standard.`;
  protected readonly automatic = this.data.account?.automatic
    ? $localize`Yes. The VAT is in the account; the analysis sets no booking key here. Not changed for accounts of the standard.`
    : $localize`No. The analysis sets the booking key by the invoice's tax case.`;

  protected readonly number = signal(this.data.account?.number ?? '');
  protected readonly name = signal(this.data.account?.name ?? '');
  protected readonly category = signal(this.data.account?.category ?? 'EXPENSE');
  protected readonly description = signal(this.data.account?.description ?? '');
  protected readonly fitsFor = signal((this.data.account?.fitsFor ?? []).join('\n'));
  protected readonly notFor = signal((this.data.account?.notFor ?? []).join('\n'));
  protected readonly invoices = computed(() => categoryInvoices(this.category()));
  protected readonly tried = signal(false);
  protected readonly saving = signal(false);
  protected readonly failure = signal<string | null>(null);

  protected readonly numberError = computed(() =>
    this.tried() && this.adding && !/^\d{4}$/.test(this.number().trim())
      ? $localize`Please give a four-digit account number.`
      : null,
  );
  protected readonly nameError = computed(() =>
    this.tried() && !this.name().trim() ? $localize`Please give the name.` : null,
  );
  protected readonly descriptionError = computed(() =>
    this.tried() && !this.description().trim()
      ? $localize`Please say what the account is for.`
      : null,
  );

  // As many and as long as the analysis reads them, as the server takes them.
  protected examplesError(text: string): string | null {
    const examples = lines(text);
    return this.tried() &&
      (examples.length > MOST_EXAMPLES || examples.some((example) => example.length > 300))
      ? $localize`At most ${MOST_EXAMPLES}:most: examples of up to 300 characters each.`
      : null;
  }

  protected async submit(): Promise<void> {
    if (this.saving()) {
      return;
    }
    this.tried.set(true);
    const invalid = this.numberError()
      ? 'number'
      : this.nameError()
        ? 'name'
        : this.descriptionError()
          ? 'description'
          : this.examplesError(this.fitsFor())
            ? 'fits-for'
            : this.examplesError(this.notFor())
              ? 'not-for'
              : null;
    if (invalid) {
      this.host.nativeElement.querySelector<HTMLElement>(`[data-field="${invalid}"]`)?.focus();
      return;
    }
    this.saving.set(true);
    this.failure.set(null);
    const outcome = await this.data.save({
      number: this.number().trim(),
      name: this.name().trim(),
      category: this.category(),
      description: this.description().trim(),
      fitsFor: lines(this.fitsFor()),
      notFor: lines(this.notFor()),
    });
    this.saving.set(false);
    if (outcome === true) {
      this.ref.close();
    } else {
      this.failure.set(outcome);
    }
  }
}

const MOST_EXAMPLES = 30;

// One example a line; blank lines are none.
function lines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line);
}
