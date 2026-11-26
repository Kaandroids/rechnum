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
 * The two confidence thresholds an analysed invoice is judged by (#386, ADR 0041): every member
 * sees them; owners and admins change them, for invoices analysed afterwards.
 */
@Component({
  selector: 'app-threshold-settings',
  imports: [UiAlert, UiButton, UiFormField, UiInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section
      aria-labelledby="thresholds-heading"
      class="flex flex-col rounded-lg border border-subtle bg-surface"
    >
      <div class="flex flex-col gap-1 border-b border-subtle px-5 py-4 sm:px-6">
        <h2 id="thresholds-heading" class="font-display text-xl font-extrabold" i18n>
          Checking the analysis
        </h2>
        <p class="max-w-2xl text-sm text-muted" i18n>
          The analysis says how sure it is of each value. Below one of these, an invoice needs your
          action: you check it before it goes on.
        </p>
      </div>
      <form
        id="thresholds"
        class="flex flex-col gap-5 px-5 py-5 sm:px-6"
        (submit)="$event.preventDefault(); save()"
      >
        <!-- Side by side, each with what it means; stacked on a phone. -->
        <div class="grid gap-5 sm:grid-cols-2 sm:gap-7">
          @if (canEdit()) {
            <ui-form-field
              label="Average of an invoice"
              i18n-label
              [hint]="averageHint()"
              [error]="averageError()"
            >
              <!-- A short field: three digits and the sign. -->
              <span class="flex w-32 items-center gap-2">
                <input
                  uiInput
                  data-field="average"
                  inputmode="numeric"
                  maxlength="3"
                  class="text-right tabular-nums"
                  [value]="average()"
                  (input)="average.set($any($event.target).value); saved.set(false)"
                />
                <span aria-hidden="true">%</span>
              </span>
            </ui-form-field>
            <ui-form-field
              label="At least for each value"
              i18n-label
              [hint]="minimumHint()"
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
                  (input)="minimum.set($any($event.target).value); saved.set(false)"
                />
                <span aria-hidden="true">%</span>
              </span>
            </ui-form-field>
          } @else {
            <div class="flex flex-col gap-1">
              <span class="font-bold" i18n>Average of an invoice</span>
              <span class="text-sm font-bold tabular-nums">{{ thresholds().average }} %</span>
              <span class="text-sm text-muted">{{ averageHint() }}</span>
            </div>
            <div class="flex flex-col gap-1">
              <span class="font-bold" i18n>At least for each value</span>
              <span class="text-sm font-bold tabular-nums">{{ thresholds().minimum }} %</span>
              <span class="text-sm text-muted">{{ minimumHint() }}</span>
            </div>
          }
        </div>
        <ui-alert tone="info" i18n>
          A change holds for invoices analysed afterwards. Invoices analysed before keep their
          status.
        </ui-alert>
        @if (changedNote(); as note) {
          <p class="text-sm text-muted">{{ note }}</p>
        }
        <!-- Here, not by Save: it stays when a refusal turns the page read-only. -->
        @if (failure(); as message) {
          <ui-alert id="thresholds-failure" tabindex="-1">{{ message }}</ui-alert>
        }
      </form>
      @if (canEdit()) {
        <div
          class="flex flex-wrap items-center justify-end gap-3 rounded-b-lg border-t border-subtle bg-ground px-5 py-3 sm:px-6"
        >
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
          <!-- There from the start, so what comes is read out. -->
          <span role="status" class="text-sm text-muted">
            @if (saved()) {
              <ng-container i18n>Saved.</ng-container>
            }
          </span>
          <button
            uiButton
            type="submit"
            form="thresholds"
            [attr.aria-disabled]="!canSave() || null"
            i18n
          >
            Save
          </button>
        </div>
      }
    </section>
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

  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  protected readonly thresholds = linkedSignal(() => this.initial());
  /** What the person typed, as typed; checked before it is sent. */
  protected readonly average = linkedSignal(() => String(this.thresholds().average));
  protected readonly minimum = linkedSignal(() => String(this.thresholds().minimum));
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly failure = signal<string | null>(null);

  protected readonly averageHint = computed(
    () =>
      $localize`The mean confidence over all values of an invoice. Default: ${this.thresholds().defaultAverage}:default:\u00a0%.`,
  );
  protected readonly minimumHint = computed(
    () =>
      $localize`The confidence each single value must at least have. Default: ${this.thresholds().defaultMinimum}:default:\u00a0%.`,
  );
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
  private readonly unchanged = computed(
    () =>
      Number(this.average()) === this.thresholds().average &&
      Number(this.minimum()) === this.thresholds().minimum,
  );
  protected readonly canSave = computed(
    () => !this.unchanged() && !this.averageError() && !this.minimumError() && !this.saving(),
  );
  protected readonly atDefaults = computed(
    () =>
      Number(this.average()) === this.thresholds().defaultAverage &&
      Number(this.minimum()) === this.thresholds().defaultMinimum,
  );

  /** "Last changed by Anna Neumann on 20 Nov 2026"; none while rechnum's defaults hold. */
  protected readonly changedNote = computed(() => {
    const thresholds = this.thresholds();
    if (!thresholds.changedAt) {
      return null;
    }
    const day = formatDate(thresholds.changedAt, 'mediumDate', this.locale);
    const name = personName(thresholds.changedBy ?? undefined);
    return name
      ? $localize`Last changed by ${name}:name: on ${day}:day:`
      : $localize`Last changed on ${day}:day: by an account that no longer exists`;
  });

  // The way back goes once taken: focus goes to the first value it set.
  protected toDefaults(): void {
    this.average.set(String(this.thresholds().defaultAverage));
    this.minimum.set(String(this.thresholds().defaultMinimum));
    this.saved.set(false);
    this.focus('[data-field="average"]');
  }

  protected async save(): Promise<void> {
    if (!this.canSave()) {
      // A wrong value is said where it is: the field with it takes focus and reads its error out.
      if (this.averageError()) {
        this.focus('[data-field="average"]');
      } else if (this.minimumError()) {
        this.focus('[data-field="minimum"]');
      }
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
      this.saved.set(true);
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

// Whole percentages from 1 to 100, as the server takes them.
function bounds(text: string): string | null {
  return /^\d{1,3}$/.test(text.trim()) && Number(text) >= 1 && Number(text) <= 100
    ? null
    : $localize`Please enter a whole number from 1 to 100.`;
}
