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
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { OrganizationChart, SettingsService } from '../api';
import { Organizations } from '../organization/organizations';
import { UiAlert, UiButton } from '../ui';
import { focusOnceDrawn } from '../ui/focus';
import { saveFailure } from './save-failure';

type Chart = NonNullable<OrganizationChart['chart']>;

/**
 * The chart of accounts the organization books with (#445, design canvas version 164,
 * "Einstellungen · Kontenrahmen"): the analysis proposes accounts from it, none until it is chosen.
 * SKR 04 shows as coming: rechnum has no standard of it yet (ADR 0055).
 */
@Component({
  selector: 'app-chart-settings',
  imports: [UiAlert, UiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section
      aria-labelledby="chart-heading"
      class="flex flex-col rounded-lg border border-subtle bg-surface"
    >
      <div class="flex flex-col gap-1 border-b border-subtle px-5 py-4 sm:px-6">
        <h2 id="chart-heading" class="font-display text-xl font-extrabold" i18n>
          Chart of accounts
        </h2>
        <p class="max-w-2xl text-sm text-muted" i18n>
          The chart of accounts your company books with. The analysis proposes accounts from it. If
          in doubt, ask your tax advisor.
        </p>
      </div>
      <div class="flex flex-col gap-4 px-5 py-5 sm:px-6">
        @if (canEdit()) {
          <fieldset class="flex flex-col gap-2">
            <legend class="mb-2 font-bold" i18n>Chart of accounts</legend>
            @if (saved().copy; as copy) {
              <!-- In the group, so it is read with it: no option is checked while a copy is in use. A copy is
                   chosen and adapted on the page "Kontenrahmen" (#457). -->
              <p class="text-sm wrap-anywhere" i18n>In use: {{ copy.name }}, your copy.</p>
            }
            <div class="flex flex-wrap gap-3">
              <label
                class="flex min-w-0 flex-[1_1_15rem] cursor-pointer items-start gap-2.5 rounded-lg border px-3.5 py-3"
                [class.border-ink]="chart() === 'SKR03'"
                [class.shadow-[0_0_0_1px_var(--color-ink)]]="chart() === 'SKR03'"
                [class.border-line]="chart() !== 'SKR03'"
              >
                <input
                  type="radio"
                  name="chart"
                  data-chart="SKR03"
                  class="mt-0.5 size-4.5 shrink-0 accent-ink"
                  [checked]="chart() === 'SKR03'"
                  (change)="pick('SKR03')"
                />
                <span class="flex flex-col gap-0.5">
                  <strong>SKR 03</strong>
                  <span class="text-sm text-muted" i18n>
                    Structured by how the business runs; common in small and medium-sized companies.
                  </span>
                </span>
              </label>
              <!-- Shown, not chosen: rechnum has no standard SKR 04 yet (ADR 0055). -->
              <label
                class="flex min-w-0 flex-[1_1_15rem] cursor-not-allowed items-start gap-2.5 rounded-lg border border-line px-3.5 py-3 text-muted"
              >
                <input
                  type="radio"
                  name="chart"
                  data-chart="SKR04"
                  class="mt-0.5 size-4.5 shrink-0"
                  disabled
                />
                <span class="flex flex-col gap-0.5">
                  <strong>SKR 04</strong>
                  <span class="text-sm" i18n>
                    Structured like the annual accounts; common in corporations. Coming soon.
                  </span>
                </span>
              </label>
            </div>
          </fieldset>
        } @else {
          <span class="font-bold wrap-anywhere">{{ shown(saved()) }}</span>
        }
        @if (!saved().chart && !saved().copy) {
          <p class="text-sm text-muted" i18n>
            Not chosen yet: until then the analysis proposes no accounts.
          </p>
        }
        <!-- Here, not by Save: it stays when a refusal turns the page read-only. -->
        @if (failure(); as message) {
          <ui-alert id="chart-failure" tabindex="-1">{{ message }}</ui-alert>
        }
      </div>
      @if (canEdit()) {
        <div
          class="flex flex-wrap items-center justify-end gap-3 rounded-b-lg border-t border-subtle bg-ground px-5 py-3 sm:px-6"
        >
          <span role="status" class="text-sm text-muted">
            @if (justSaved()) {
              <ng-container i18n>Saved.</ng-container>
            }
          </span>
          <button
            id="chart-save"
            uiButton
            type="button"
            [attr.aria-disabled]="!canSave() || null"
            (click)="save()"
            i18n
          >
            Save
          </button>
        </div>
      }
    </section>
  `,
})
export class ChartSettings {
  private readonly api = inject(SettingsService);
  private readonly organizations = inject(Organizations);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  /** As the server holds it when the page loaded. */
  readonly initial = input.required<OrganizationChart>();

  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  protected readonly saved = linkedSignal(() => this.initial());
  protected readonly chart = linkedSignal<Chart | null>(() => this.saved().chart ?? null);
  protected readonly saving = signal(false);
  protected readonly justSaved = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly canSave = computed(
    () => !!this.chart() && this.chart() !== this.saved().chart && !this.saving(),
  );

  protected shown(inUse: OrganizationChart): string {
    const chart = inUse.chart;
    return chart === 'SKR03'
      ? 'SKR 03'
      : chart === 'SKR04'
        ? 'SKR 04'
        : (inUse.copy?.name ?? $localize`Not chosen`);
  }

  protected pick(chart: Chart): void {
    this.chart.set(chart);
    this.justSaved.set(false);
  }

  protected async save(): Promise<void> {
    const chart = this.chart();
    if (!this.canSave() || !chart) {
      return;
    }
    this.saving.set(true);
    this.failure.set(null);
    try {
      const saved = await firstValueFrom(this.api.changeChart({ chart }));
      if (this.destroyRef.destroyed) {
        return;
      }
      this.saved.set(saved);
      this.justSaved.set(true);
    } catch (error) {
      const { message, refused } = await saveFailure(error, this.organizations);
      if (this.destroyRef.destroyed) {
        return;
      }
      this.failure.set(message);
      if (refused) {
        focusOnceDrawn(this.host, '#chart-failure', this.injector);
      }
    } finally {
      this.saving.set(false);
    }
  }
}
