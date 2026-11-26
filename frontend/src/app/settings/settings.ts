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
  LOCALE_ID,
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SettingsService, Thresholds } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { personName } from '../document/document-format';
import { Organizations } from '../organization/organizations';
import { UiAlert, UiButton, UiFormField, UiHeading, UiInput } from '../ui';
import { focusOnceDrawn } from '../ui/focus';

/**
 * What holds for the organization (design canvas version 160, "Einstellungen"): first the two
 * confidence thresholds an analysed invoice is judged by (#386, ADR 0041). Every member sees them;
 * owners and admins change them, for invoices analysed afterwards.
 */
@Component({
  selector: 'app-settings',
  imports: [UiAlert, UiButton, UiFormField, UiHeading, UiInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-6' },
  template: `
    <div class="flex max-w-2xl flex-col gap-2">
      <h1 id="settings-heading" uiHeading tabindex="-1" class="outline-none" i18n>Settings</h1>
      <p class="text-muted" i18n>
        What holds for {{ organizations.current()?.name }}: when an analysed invoice needs your
        action.
      </p>
    </div>

    @if (failed()) {
      <div class="flex flex-col items-start gap-3">
        <ui-alert class="max-w-2xl" i18n
          >The settings could not be loaded. Please try again in a few minutes.</ui-alert
        >
        <button id="settings-retry" uiButton="secondary" type="button" (click)="retry()" i18n>
          Try again
        </button>
      </div>
    } @else if (thresholds(); as thresholds) {
      @if (!canEdit()) {
        <!-- Why the page offers nothing to change. -->
        <ui-alert class="max-w-2xl" tone="info" i18n>
          Only owners and administrators can change the settings. You see what holds.
        </ui-alert>
      }
      <section
        aria-labelledby="thresholds-heading"
        class="flex flex-col rounded-lg border border-subtle bg-surface"
      >
        <div class="flex flex-col gap-1 border-b border-subtle px-5 py-4 sm:px-6">
          <h2 id="thresholds-heading" class="font-display text-xl font-extrabold" i18n>
            Checking the analysis
          </h2>
          <p class="max-w-2xl text-sm text-muted" i18n>
            The analysis says how sure it is of each value. Below one of these, an invoice needs
            your action: you check it before it goes on.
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
                <span class="text-sm font-bold tabular-nums">{{ thresholds.average }} %</span>
                <span class="text-sm text-muted">{{ averageHint() }}</span>
              </div>
              <div class="flex flex-col gap-1">
                <span class="font-bold" i18n>At least for each value</span>
                <span class="text-sm font-bold tabular-nums">{{ thresholds.minimum }} %</span>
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
          @if (saveFailure(); as message) {
            <ui-alert id="settings-save-failure" tabindex="-1">{{ message }}</ui-alert>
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
    } @else {
      <div
        role="status"
        aria-busy="true"
        class="flex flex-col gap-3 rounded-lg border border-subtle p-6"
      >
        <span class="h-3 w-2/5 rounded-full bg-subtle"></span>
        <span class="h-3 w-3/5 rounded-full bg-subtle"></span>
        <p class="text-sm text-muted" i18n>Loading the settings…</p>
      </div>
    }
  `,
})
export class Settings {
  private readonly api = inject(SettingsService);
  protected readonly organizations = inject(Organizations);
  private readonly destroyRef = inject(DestroyRef);
  private readonly locale = inject(LOCALE_ID);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  protected readonly thresholds = signal<Thresholds | null>(null);
  protected readonly failed = signal(false);
  /** What the person typed, as typed; checked before it is sent. */
  protected readonly average = signal('');
  protected readonly minimum = signal('');
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly saveFailure = signal<string | null>(null);
  // Counts the loads: an answer for an earlier one is not shown over a later one.
  private version = 0;

  protected readonly averageHint = computed(
    () =>
      $localize`The mean confidence over all values of an invoice. Default: ${this.thresholds()?.defaultAverage}:default:\u00a0%.`,
  );
  protected readonly minimumHint = computed(
    () =>
      $localize`The confidence each single value must at least have. Default: ${this.thresholds()?.defaultMinimum}:default:\u00a0%.`,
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
  private readonly unchanged = computed(() => {
    const thresholds = this.thresholds();
    return (
      !thresholds ||
      (Number(this.average()) === thresholds.average &&
        Number(this.minimum()) === thresholds.minimum)
    );
  });
  protected readonly canSave = computed(
    () => !this.unchanged() && !this.averageError() && !this.minimumError() && !this.saving(),
  );
  protected readonly atDefaults = computed(() => {
    const thresholds = this.thresholds();
    return (
      !thresholds ||
      (Number(this.average()) === thresholds.defaultAverage &&
        Number(this.minimum()) === thresholds.defaultMinimum)
    );
  });

  /** "Last changed by Anna Neumann on 20 Nov 2026"; none while rechnum's defaults hold. */
  protected readonly changedNote = computed(() => {
    const thresholds = this.thresholds();
    if (!thresholds?.changedAt) {
      return null;
    }
    const day = formatDate(thresholds.changedAt, 'mediumDate', this.locale);
    const name = personName(thresholds.changedBy ?? undefined);
    return name
      ? $localize`Last changed by ${name}:name: on ${day}:day:`
      : $localize`Last changed on ${day}:day: by an account that no longer exists`;
  });

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    const version = ++this.version;
    this.failed.set(false);
    this.thresholds.set(null);
    try {
      const thresholds = await firstValueFrom(this.api.readThresholds());
      if (this.outdated(version)) {
        return;
      }
      this.show(thresholds);
    } catch {
      if (!this.outdated(version)) {
        this.failed.set(true);
      }
    }
  }

  // The button goes while it is pressed: what failed, or the settings now there, take focus.
  protected async retry(): Promise<void> {
    const version = this.version + 1;
    await this.load();
    if (!this.outdated(version)) {
      this.focus(this.failed() ? '#settings-retry' : '#settings-heading');
    }
  }

  // The way back goes once taken: focus goes to the first value it set.
  protected toDefaults(): void {
    const thresholds = this.thresholds();
    if (thresholds) {
      this.average.set(String(thresholds.defaultAverage));
      this.minimum.set(String(thresholds.defaultMinimum));
      this.saved.set(false);
      this.focus('[data-field="average"]');
    }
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
    const version = this.version;
    this.saving.set(true);
    this.saveFailure.set(null);
    try {
      const thresholds = await firstValueFrom(
        this.api.changeThresholds({
          average: Number(this.average()),
          minimum: Number(this.minimum()),
        }),
      );
      if (this.outdated(version)) {
        return;
      }
      this.show(thresholds);
      this.saved.set(true);
    } catch (error) {
      if (this.outdated(version)) {
        return;
      }
      const failure = apiFailure(error);
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden) {
        // Rights come with the list of organizations: loaded again, the page turns read-only.
        await this.organizations.selectAny().catch(() => undefined);
        if (!this.outdated(version)) {
          this.saveFailure.set(
            $localize`You may no longer change the settings of this organization.`,
          );
          // Save went with the right to change: the message takes focus.
          this.focus('#settings-save-failure');
        }
        return;
      }
      this.saveFailure.set(
        failure.kind === 'rate-limited'
          ? apiFailureMessage(failure)
          : failure.kind === 'rejected' && failure.status === HttpStatusCode.BadRequest
            ? // Trying again would not help: the values are what was refused.
              $localize`These values were not accepted: whole numbers from 1 to 100, the minimum not above the average.`
            : $localize`The settings could not be saved. Please try again in a few minutes.`,
      );
    } finally {
      if (!this.outdated(version)) {
        this.saving.set(false);
      }
    }
  }

  private show(thresholds: Thresholds): void {
    this.thresholds.set(thresholds);
    this.average.set(String(thresholds.average));
    this.minimum.set(String(thresholds.minimum));
  }

  private focus(selector: string): void {
    focusOnceDrawn(this.host, selector, this.injector);
  }

  private outdated(version: number): boolean {
    return this.destroyRef.destroyed || version !== this.version;
  }
}

// Whole percentages from 1 to 100, as the server takes them.
function bounds(text: string): string | null {
  return /^\d{1,3}$/.test(text.trim()) && Number(text) >= 1 && Number(text) <= 100
    ? null
    : $localize`Please enter a whole number from 1 to 100.`;
}
