import { HttpStatusCode } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { OrganizationTaxIds, SettingsService } from '../api';
import { Organizations } from '../organization/organizations';
import { UiAlert, UiButton, UiFormField, UiInput } from '../ui';
import { focusOnceDrawn } from '../ui/focus';
import { saveFailure } from './save-failure';

/**
 * The organization's tax ids (#442), once for all its sites, both optional: later they tell an
 * invoice addressed to the organization (#443). Checked as the server checks them, so a wrong one
 * is said before it is sent.
 */
@Component({
  selector: 'app-tax-id-settings',
  imports: [UiAlert, UiButton, UiFormField, UiInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <form
      id="tax-ids"
      class="flex flex-col gap-5"
      novalidate
      (submit)="$event.preventDefault(); save()"
    >
      <p class="max-w-2xl text-sm text-muted" i18n>
        Your company's tax numbers, as they stand on invoices to you. From them rechnum will tell
        whether an invoice is addressed to your company.
      </p>
      <div class="grid gap-5 sm:grid-cols-2 sm:gap-7">
        @if (canEdit()) {
          <ui-form-field label="VAT id" i18n-label [error]="vatIdError()">
            <input
              uiInput
              data-field="vat-id"
              class="max-w-80"
              maxlength="20"
              autocomplete="off"
              placeholder="For example DE123456788"
              i18n-placeholder
              [value]="vatId()"
              (input)="vatId.set($any($event.target).value); saved.set(false)"
              (blur)="vatIdLeft.set(true)"
            />
          </ui-form-field>
          <ui-form-field label="Tax number" i18n-label [error]="taxNumberError()">
            <input
              uiInput
              data-field="tax-number"
              class="max-w-80"
              maxlength="40"
              autocomplete="off"
              placeholder="For example 37/123/45678"
              i18n-placeholder
              [value]="taxNumber()"
              (input)="taxNumber.set($any($event.target).value); saved.set(false)"
              (blur)="taxNumberLeft.set(true)"
            />
          </ui-form-field>
        } @else {
          <div class="flex flex-col gap-1">
            <span class="font-bold" i18n>VAT id</span>
            <span class="text-sm font-bold break-words">{{ shown(taxIds().vatId) }}</span>
          </div>
          <div class="flex flex-col gap-1">
            <span class="font-bold" i18n>Tax number</span>
            <span class="text-sm font-bold break-words">{{ shown(taxIds().taxNumber) }}</span>
          </div>
        }
      </div>
      <!-- Here, not by Save: it stays when a refusal turns the page read-only. -->
      @if (failure(); as message) {
        <ui-alert id="tax-ids-failure" tabindex="-1">{{ message }}</ui-alert>
      }
      @if (canEdit()) {
        <div class="flex flex-wrap items-center justify-end gap-3">
          <!-- There from the start, so what comes is read out. -->
          <span role="status" class="text-sm text-muted">
            @if (saved()) {
              <ng-container i18n>Saved.</ng-container>
            }
          </span>
          <button uiButton="secondary" type="button" (click)="cancelled.emit()" i18n>Cancel</button>
          <button uiButton type="submit" [attr.aria-disabled]="!dirty() || saving() || null" i18n>
            Save
          </button>
        </div>
      }
    </form>
  `,
})
export class TaxIdSettings {
  private readonly api = inject(SettingsService);
  private readonly organizations = inject(Organizations);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  /** As the server holds them when the page loaded. */
  readonly initial = input.required<OrganizationTaxIds>();
  /** The tax ids as saved, after each save. */
  readonly updated = output<OrganizationTaxIds>();
  /** Cancel pressed: the page closes the section, asking first while something is unsaved. */
  readonly cancelled = output();

  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  protected readonly taxIds = linkedSignal(() => this.initial());
  protected readonly vatId = linkedSignal(() => this.taxIds().vatId ?? '');
  protected readonly taxNumber = linkedSignal(() => this.taxIds().taxNumber ?? '');
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly failure = signal<string | null>(null);
  // Errors show once the person left the field or tried to save, not on every keystroke.
  private readonly tried = signal(false);
  protected readonly vatIdLeft = signal(false);
  protected readonly taxNumberLeft = signal(false);

  private readonly vatIdWrong = computed(() => !germanVatId(this.vatId()));
  private readonly taxNumberWrong = computed(() => !germanTaxNumber(this.taxNumber()));
  protected readonly vatIdError = computed(() =>
    !(this.tried() || this.vatIdLeft()) || !this.vatIdWrong()
      ? null
      : $localize`A VAT id is not built like this; for example DE123456788.`,
  );
  protected readonly taxNumberError = computed(() =>
    !(this.tried() || this.taxNumberLeft()) || !this.taxNumberWrong()
      ? null
      : $localize`A tax number has 10, 11 or 13 digits; for example 37/123/45678.`,
  );
  /** Whether what is typed differs from what is saved: leaving it then asks first. */
  readonly dirty = computed(
    () =>
      written(this.vatId()).toUpperCase() !== (this.taxIds().vatId ?? '') ||
      this.taxNumber().trim() !== (this.taxIds().taxNumber ?? ''),
  );

  /** Back to what is saved: what was typed goes, and with it what was said about it. */
  reset(): void {
    this.vatId.set(this.taxIds().vatId ?? '');
    this.taxNumber.set(this.taxIds().taxNumber ?? '');
    this.forget();
    this.saved.set(false);
    this.failure.set(null);
  }

  // What comes next is typed afresh, its errors again once a field is left or saving is tried.
  private forget(): void {
    this.tried.set(false);
    this.vatIdLeft.set(false);
    this.taxNumberLeft.set(false);
  }

  protected shown(value: string | null | undefined): string {
    return value || $localize`Not given`;
  }

  protected async save(): Promise<void> {
    if (!this.dirty() || this.saving()) {
      return;
    }
    // A wrong value is said where it is: the field with it takes focus and reads its error out.
    if (this.vatIdWrong() || this.taxNumberWrong()) {
      this.tried.set(true);
      this.focus(this.vatIdWrong() ? '[data-field="vat-id"]' : '[data-field="tax-number"]');
      return;
    }
    this.saving.set(true);
    this.failure.set(null);
    try {
      const taxIds = await firstValueFrom(
        this.api.changeTaxIds({
          vatId: this.vatId().trim() || null,
          taxNumber: this.taxNumber().trim() || null,
        }),
      );
      if (this.destroyRef.destroyed) {
        return;
      }
      this.taxIds.set(taxIds);
      this.saved.set(true);
      this.forget();
      this.updated.emit(taxIds);
    } catch (error) {
      const { message, refused } = await saveFailure(error, this.organizations, {
        [HttpStatusCode.BadRequest]: $localize`These tax ids were not accepted: a German VAT id and a German tax number.`,
      });
      if (this.destroyRef.destroyed) {
        return;
      }
      this.failure.set(message);
      if (refused) {
        this.focus('#tax-ids-failure');
      }
    } finally {
      this.saving.set(false);
    }
  }

  private focus(selector: string): void {
    focusOnceDrawn(this.host, selector, this.injector);
  }
}

// Without the spaces, dots, dashes and slashes it is printed with, as the server writes it.
function written(text: string): string {
  return text.replace(/[\s.\-/]/g, '');
}

// A German organization's VAT id: DE and nine digits, the last a check digit (ISO 7064, MOD 11,10),
// as the analysis checks one on an invoice. None is fine too.
function germanVatId(text: string): boolean {
  const id = written(text).toUpperCase();
  if (!id) {
    return true;
  }
  if (!/^DE\d{9}$/.test(id)) {
    return false;
  }
  let product = 10;
  for (let position = 2; position < 10; position++) {
    const sum = (Number(id[position]) + product) % 10;
    product = ((sum === 0 ? 10 : sum) * 2) % 11;
  }
  return (11 - product) % 10 === Number(id[10]);
}

// The digits of a German tax number: 10 or 11 as the states' tax offices print it, 13 in the
// federal notation. None is fine too.
function germanTaxNumber(text: string): boolean {
  const digits = written(text);
  return !digits || /^(\d{10,11}|\d{13})$/.test(digits);
}
