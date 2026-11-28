import { formatDate } from '@angular/common';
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
  LOCALE_ID,
  output,
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SettingsService, Thresholds } from '../api';
import { personName } from '../document/document-format';
import { Organizations } from '../organization/organizations';
import { UiAlert, UiButton, UiFormField, UiInput } from '../ui';
import { focusOnceDrawn } from '../ui/focus';
import { saveFailure } from './save-failure';

/**
 * The two confidence thresholds an analysed invoice is judged by (#386, ADR 0041), side by side
 * with their defaults and an example of one value judged (design canvas):
 * every member sees them; owners and admins change them, for invoices analysed afterwards. The
 * settings page shows it inside its section and closes it on Cancel.
 */
@Component({
  selector: 'app-threshold-settings',
  imports: [UiAlert, UiButton, UiFormField, UiInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <form
      id="thresholds"
      class="flex flex-col gap-5"
      novalidate
      (submit)="$event.preventDefault(); save()"
    >
      <p class="max-w-2xl text-sm text-muted" i18n>
        Below one of these values an invoice needs your check.
      </p>
      <!-- Side by side, each with its default; stacked on a phone. -->
      <div class="grid gap-5 sm:grid-cols-2 sm:gap-7">
        @if (canEdit()) {
          <ui-form-field
            label="At least for each value"
            i18n-label="threshold field|"
            [hint]="defaultHint(thresholds().defaultMinimum)"
            [error]="minimumError()"
          >
            <!-- A short field: three digits and the sign. -->
            <span class="flex w-32 items-center gap-2">
              <input
                uiInput
                data-field="minimum"
                inputmode="numeric"
                maxlength="3"
                class="text-right tabular-nums"
                [value]="minimum()"
                (input)="minimum.set($any($event.target).value); justSaved.set(false)"
              />
              <span aria-hidden="true">%</span>
            </span>
          </ui-form-field>
          <ui-form-field
            label="Average of an invoice at least"
            i18n-label
            [hint]="defaultHint(thresholds().defaultAverage)"
            [error]="averageError()"
          >
            <span class="flex w-32 items-center gap-2">
              <input
                uiInput
                data-field="average"
                inputmode="numeric"
                maxlength="3"
                class="text-right tabular-nums"
                [value]="average()"
                (input)="average.set($any($event.target).value); justSaved.set(false)"
              />
              <span aria-hidden="true">%</span>
            </span>
          </ui-form-field>
        } @else {
          <div class="flex flex-col gap-1">
            <span class="text-sm font-semibold" i18n="threshold field|"
              >At least for each value</span
            >
            <span class="font-bold tabular-nums" data-value="minimum"
              >{{ thresholds().minimum }}&nbsp;%</span
            >
            <span class="text-sm text-muted">{{ defaultHint(thresholds().defaultMinimum) }}</span>
          </div>
          <div class="flex flex-col gap-1">
            <span class="text-sm font-semibold" i18n>Average of an invoice at least</span>
            <span class="font-bold tabular-nums" data-value="average"
              >{{ thresholds().average }}&nbsp;%</span
            >
            <span class="text-sm text-muted">{{ defaultHint(thresholds().defaultAverage) }}</span>
          </div>
        }
      </div>
      <p class="max-w-2xl text-sm text-muted" i18n>
        Higher values: more invoices come to you, fewer mistakes go unnoticed.
      </p>
      <!-- What the minimum does to one value, following the field as it is typed. The sentence is
           the text; the bar shows the same and is hidden from screen readers. -->
      <div class="flex max-w-md flex-col gap-2 rounded-md bg-ground px-4 py-3">
        <p class="text-sm" data-example>
          <ng-container i18n
            >Net total,
            {{
              EXAMPLE  // i18n(ph="confidence")
            }}&nbsp;% sure</ng-container
          >
          <span aria-hidden="true"> → </span>
          @if (exampleNeedsAction()) {
            <strong class="text-attention-ink" i18n>Action needed</strong>
          } @else {
            <span class="text-muted" i18n>In order</span>
          }
        </p>
        <div aria-hidden="true" class="relative mt-5 h-2 rounded-full bg-subtle">
          <span
            class="absolute -top-5 -translate-x-1/2 text-xs text-muted tabular-nums"
            [style.left.%]="exampleMinimum()"
            >{{ exampleMinimum() }}&nbsp;%</span
          >
          <span
            class="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 bg-line-strong"
            [style.left.%]="exampleMinimum()"
          ></span>
          <span
            class="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink"
            [style.left.%]="EXAMPLE"
          ></span>
        </div>
      </div>
      @if (changedNote(); as note) {
        <p class="text-sm text-muted">{{ note }}</p>
      }
      <!-- Here, not by Save: it stays when a refusal turns the page read-only. -->
      @if (failure(); as message) {
        <ui-alert id="thresholds-failure" tabindex="-1">{{ message }}</ui-alert>
      }
      @if (canEdit()) {
        <div class="flex flex-wrap items-center justify-end gap-3">
          @if (!atDefaults()) {
            <button
              uiButton="text"
              size="small"
              type="button"
              class="mr-auto"
              (click)="toDefaults()"
              i18n
            >
              Back to the defaults
            </button>
          }
          <!-- The rule of ADR 0041, said where it takes effect. -->
          <p class="text-sm text-muted" i18n>
            Holds for invoices analysed after saving. Invoices analysed before keep their status.
          </p>
          <!-- There from the start, so what comes is read out. -->
          <span role="status" class="text-sm text-muted">
            @if (justSaved()) {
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
export class ThresholdSettings {
  private readonly api = inject(SettingsService);
  private readonly organizations = inject(Organizations);
  private readonly destroyRef = inject(DestroyRef);
  private readonly locale = inject(LOCALE_ID);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  /** As the server holds them when the page loaded. */
  readonly initial = input.required<Thresholds>();
  /** The thresholds as saved, after each save. */
  readonly updated = output<Thresholds>();
  /** Cancel pressed: the page closes the section, asking first while something is unsaved. */
  readonly cancelled = output();

  /** The confidence of the example value, below the defaults' minimum. */
  protected readonly EXAMPLE = 64;
  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  protected readonly thresholds = linkedSignal(() => this.initial());
  /** What the person typed, as typed; checked before it is sent. */
  protected readonly average = linkedSignal(() => String(this.thresholds().average));
  protected readonly minimum = linkedSignal(() => String(this.thresholds().minimum));
  protected readonly saving = signal(false);
  protected readonly justSaved = signal(false);
  protected readonly failure = signal<string | null>(null);

  protected readonly averageError = computed(() => bounds(this.average()));
  protected readonly minimumError = computed(() => {
    const error = bounds(this.minimum());
    if (error || this.averageError()) {
      return error;
    }
    // As high as the average is allowed: then every value below the average is doubtful.
    return Number(this.minimum()) > Number(this.average())
      ? $localize`The minimum may not be above the average.`
      : null;
  });
  /** Whether what is typed differs from what is saved: leaving it then asks first. */
  readonly dirty = computed(
    () =>
      Number(this.average()) !== this.thresholds().average ||
      Number(this.minimum()) !== this.thresholds().minimum,
  );
  protected readonly atDefaults = computed(
    () =>
      Number(this.average()) === this.thresholds().defaultAverage &&
      Number(this.minimum()) === this.thresholds().defaultMinimum,
  );
  /** The minimum the example is judged by: as typed while it is a valid one, else as saved. */
  protected readonly exampleMinimum = computed(() =>
    bounds(this.minimum()) ? this.thresholds().minimum : Number(this.minimum()),
  );
  // As the analysis judges a value (ADR 0041): below the minimum, it is doubtful.
  protected readonly exampleNeedsAction = computed(() => this.EXAMPLE < this.exampleMinimum());

  protected readonly changedNote = computed(() => changedNote(this.thresholds(), this.locale));

  protected defaultHint(value: number): string {
    return $localize`Default: ${value}:default:\u00a0%`;
  }

  /** Back to what is saved: what was typed goes, and with it what was said about it. */
  reset(): void {
    this.average.set(String(this.thresholds().average));
    this.minimum.set(String(this.thresholds().minimum));
    this.justSaved.set(false);
    this.failure.set(null);
  }

  // The way back goes once taken: focus goes to the first value it set.
  protected toDefaults(): void {
    this.average.set(String(this.thresholds().defaultAverage));
    this.minimum.set(String(this.thresholds().defaultMinimum));
    this.justSaved.set(false);
    this.focus('[data-field="minimum"]');
  }

  protected async save(): Promise<void> {
    if (!this.dirty() || this.saving()) {
      return;
    }
    // A wrong value is said where it is: the field with it takes focus and reads its error out.
    if (this.minimumError() || this.averageError()) {
      this.focus(this.minimumError() ? '[data-field="minimum"]' : '[data-field="average"]');
      return;
    }
    this.saving.set(true);
    this.failure.set(null);
    try {
      const thresholds = await firstValueFrom(
        this.api.changeThresholds({
          average: Number(this.average()),
          minimum: Number(this.minimum()),
        }),
      );
      if (this.destroyRef.destroyed) {
        return;
      }
      this.thresholds.set(thresholds);
      this.justSaved.set(true);
      this.updated.emit(thresholds);
    } catch (error) {
      const { message, refused } = await saveFailure(error, this.organizations, {
        // Trying again would not help: the values are what was refused.
        [HttpStatusCode.BadRequest]: $localize`These values were not accepted: whole numbers from 1 to 100, the minimum not above the average.`,
      });
      if (this.destroyRef.destroyed) {
        return;
      }
      this.failure.set(message);
      if (refused) {
        // Save went with the right to change: the message takes focus.
        this.focus('#thresholds-failure');
      }
    } finally {
      this.saving.set(false);
    }
  }

  private focus(selector: string): void {
    focusOnceDrawn(this.host, selector, this.injector);
  }
}

/** Whether the thresholds are rechnum's own, as an organization has them until it sets others. */
export function isDefault(thresholds: Thresholds): boolean {
  return (
    thresholds.average === thresholds.defaultAverage &&
    thresholds.minimum === thresholds.defaultMinimum
  );
}

/** "Last changed by Anna Neumann on 20 Nov 2026"; none while rechnum's defaults were never changed. */
export function changedNote(thresholds: Thresholds, locale: string): string | null {
  if (!thresholds.changedAt) {
    return null;
  }
  const day = formatDate(thresholds.changedAt, 'mediumDate', locale);
  const name = personName(thresholds.changedBy ?? undefined);
  return name
    ? $localize`Last changed by ${name}:name: on ${day}:day:`
    : $localize`Last changed on ${day}:day: by an account that no longer exists`;
}

// Whole percentages from 1 to 100, as the server takes them.
function bounds(text: string): string | null {
  return /^\d{1,3}$/.test(text.trim()) && Number(text) >= 1 && Number(text) <= 100
    ? null
    : $localize`Please enter a whole number from 1 to 100.`;
}
