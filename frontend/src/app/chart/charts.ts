import { Dialog } from '@angular/cdk/dialog';
import { formatNumber } from '@angular/common';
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
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Charts as ChartList, ChartsService, OrganizationChart, SettingsService } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { Organizations } from '../organization/organizations';
import { ROUND_OVERLAY_PANE, UiAlert, UiButton, UiHeading } from '../ui';
import { focusOnceDrawn } from '../ui/focus';
import { CopyNameDialog, CopyNameData } from './copy-name-dialog';
import { standardName } from './chart-format';

/**
 * The charts of accounts (#457, ADR 0055, design canvas version 182, "Kontenrahmen · eigene Seite"): rechnum's
 * standards, used as they are, and the organization's copies, the one in use marked. Every member sees them; owners and
 * admins copy a standard.
 */
@Component({
  selector: 'app-charts',
  imports: [RouterLink, UiAlert, UiButton, UiHeading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-6' },
  template: `
    <div class="flex max-w-2xl flex-col gap-2">
      <h1 id="charts-heading" uiHeading tabindex="-1" class="outline-none" i18n>
        Charts of accounts
      </h1>
      <p class="text-muted" i18n>
        The analysis proposes accounts from the chart your company uses. You do not change rechnum's
        standards; copy one to adapt accounts.
      </p>
    </div>
    @if (failed()) {
      <div class="flex flex-col items-start gap-3">
        <ui-alert class="max-w-2xl" i18n
          >The charts of accounts could not be loaded. Please try again in a few minutes.</ui-alert
        >
        <button id="retry-charts" uiButton="secondary" type="button" (click)="retry()" i18n>
          Try again
        </button>
      </div>
    } @else if (charts(); as charts) {
      <section aria-labelledby="standards-heading" class="flex max-w-4xl flex-col gap-3">
        <h2 id="standards-heading" class="text-lg font-extrabold" i18n>Standards of rechnum</h2>
        @for (standard of charts.standards; track standard.chart) {
          <div
            class="flex flex-wrap items-start gap-4 rounded-lg border px-5 py-4"
            [class.border-ink]="inUse(standard.chart)"
            [class.shadow-[0_0_0_1px_var(--color-ink)]]="inUse(standard.chart)"
            [class.border-subtle]="!inUse(standard.chart)"
            [class.bg-ground]="!standard.offered"
            [attr.data-standard]="standard.chart"
          >
            <div class="flex min-w-0 flex-[1_1_16rem] flex-col gap-1">
              <div class="flex flex-wrap items-center gap-2">
                <strong class="text-base" [class.text-muted]="!standard.offered">{{
                  name(standard.chart)
                }}</strong>
                @if (inUse(standard.chart)) {
                  <span class="rounded-full bg-ink px-2 py-0.5 text-xs font-bold text-white" i18n
                    >In use</span
                  >
                }
                @if (!standard.offered) {
                  <span
                    class="rounded-full border border-line bg-subtle px-2 py-0.5 text-xs font-bold text-muted"
                    i18n
                    >Coming soon</span
                  >
                }
              </div>
              <span class="text-sm text-muted">{{
                describe(standard.chart, standard.accounts)
              }}</span>
            </div>
            @if (standard.offered) {
              <div class="flex flex-wrap gap-2">
                <a
                  uiButton="secondary"
                  size="small"
                  [routerLink]="['/charts/standards', standard.chart]"
                  [attr.aria-label]="viewLabel(name(standard.chart))"
                  i18n="to look at a chart|"
                  >View</a
                >
                @if (canEdit()) {
                  <button
                    uiButton="secondary"
                    size="small"
                    type="button"
                    [attr.aria-label]="copyLabel(name(standard.chart))"
                    (click)="copy(standard.chart)"
                    i18n
                  >
                    Copy
                  </button>
                }
              </div>
            }
          </div>
        }
      </section>
      <section aria-labelledby="copies-heading" class="flex max-w-4xl flex-col gap-3">
        <h2 id="copies-heading" class="text-lg font-extrabold" i18n>Your copies</h2>
        @for (copy of charts.copies; track copy.id) {
          <div
            class="flex flex-wrap items-start gap-4 rounded-lg border px-5 py-4"
            [class.border-ink]="copyInUse(copy.id)"
            [class.shadow-[0_0_0_1px_var(--color-ink)]]="copyInUse(copy.id)"
            [class.border-subtle]="!copyInUse(copy.id)"
          >
            <div class="flex min-w-0 flex-[1_1_16rem] flex-col gap-1">
              <div class="flex flex-wrap items-center gap-2">
                <strong class="text-base wrap-anywhere">{{ copy.name }}</strong>
                @if (copyInUse(copy.id)) {
                  <span class="rounded-full bg-ink px-2 py-0.5 text-xs font-bold text-white" i18n
                    >In use</span
                  >
                }
              </div>
              <span class="text-sm text-muted">{{ copyText(copy) }}</span>
            </div>
            <a
              uiButton="secondary"
              size="small"
              [routerLink]="['/charts/copies', copy.id]"
              [attr.aria-label]="(canEdit() ? adaptLabel : viewLabel)(copy.name)"
            >
              @if (canEdit()) {
                <ng-container i18n>View and adapt</ng-container>
              } @else {
                <ng-container i18n="to look at a chart|">View</ng-container>
              }
            </a>
          </div>
        } @empty {
          <p class="rounded-lg border border-dashed border-line px-5 py-4 text-sm text-muted" i18n>
            No copy yet. Copy a standard to adapt accounts or add your own.
          </p>
        }
      </section>
    } @else {
      <div
        role="status"
        aria-busy="true"
        class="flex max-w-4xl flex-col gap-3 rounded-lg border border-subtle p-6"
      >
        <span class="h-3 w-2/5 rounded-full bg-subtle"></span>
        <span class="h-3 w-3/5 rounded-full bg-subtle"></span>
        <p class="text-sm text-muted" i18n>Loading the charts of accounts…</p>
      </div>
    }
  `,
})
export class Charts {
  private readonly api = inject(ChartsService);
  private readonly settings = inject(SettingsService);
  private readonly organizations = inject(Organizations);
  private readonly dialog = inject(Dialog);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly locale = inject(LOCALE_ID);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  protected readonly charts = signal<ChartList | null>(null);
  protected readonly chartInUse = signal<OrganizationChart | null>(null);
  protected readonly failed = signal(false);
  protected readonly name = standardName;

  constructor() {
    void this.load();
  }

  protected retry(): void {
    void this.load(true);
  }

  private async load(focusing = false): Promise<void> {
    this.failed.set(false);
    this.charts.set(null);
    try {
      const [charts, inUse] = await Promise.all([
        firstValueFrom(this.api.listCharts()),
        firstValueFrom(this.settings.readChart()),
      ]);
      if (this.destroyRef.destroyed) {
        return;
      }
      this.charts.set(charts);
      this.chartInUse.set(inUse);
    } catch {
      if (this.destroyRef.destroyed) {
        return;
      }
      this.failed.set(true);
    }
    // The button tried again is gone: focus goes to what replaced it.
    if (focusing) {
      focusOnceDrawn(
        this.host.nativeElement,
        this.failed() ? '#retry-charts' : '#charts-heading',
        this.injector,
      );
    }
  }

  protected inUse(chart: string): boolean {
    return this.chartInUse()?.chart === chart;
  }

  protected copyInUse(id: string): boolean {
    return this.chartInUse()?.copy?.id === id;
  }

  protected describe(chart: string, accounts: number): string {
    const count = formatNumber(accounts, this.locale);
    return chart === 'SKR03'
      ? $localize`Structured by how the business runs; common in small and medium-sized companies. ${count}:accounts: accounts, not changed.`
      : $localize`Structured like the annual accounts; common in corporations.`;
  }

  protected copyText(copy: {
    standard: string;
    changed: number;
    own: number;
    unused: number;
  }): string {
    const parts = [
      copy.changed ? $localize`${copy.changed}:count: changed` : null,
      copy.own ? $localize`${copy.own}:count: of your own` : null,
      copy.unused ? $localize`${copy.unused}:count: not used` : null,
    ].filter((part): part is string => !!part);
    const of = $localize`Copy of ${standardName(copy.standard)}:chart:`;
    return parts.length ? `${of} · ${parts.join(' · ')}` : `${of} · ${$localize`Not changed yet`}`;
  }

  protected viewLabel(chart: string): string {
    return $localize`View: ${chart}:chart:`;
  }

  protected readonly adaptLabel = (chart: string): string =>
    $localize`View and adapt: ${chart}:chart:`;

  protected copyLabel(chart: string): string {
    return $localize`Copy: ${chart}:chart:`;
  }

  /** A copy with a name of its own; then its page, to adapt it. */
  protected copy(chart: string): void {
    const name = standardName(chart);
    const data: CopyNameData = {
      mode: 'copy',
      of: name,
      name: $localize`${name}:chart: – copy`,
      save: async (given) => {
        try {
          const copy = await firstValueFrom(
            this.api.copyChart({ fromStandard: chart as 'SKR03', name: given }),
          );
          void this.router.navigate(['/charts/copies', copy.id]);
          return true;
        } catch (error) {
          return copyFailure(error);
        }
      },
    };
    this.dialog.open(CopyNameDialog, {
      data,
      ariaModal: true,
      ariaLabelledBy: 'copy-name-dialog-title',
      autoFocus: '[data-initial-focus]',
      restoreFocus: true,
      backdropClass: 'bg-ink/45',
      panelClass: ROUND_OVERLAY_PANE,
      maxWidth: 'none',
    });
  }
}

/** What the name dialog says when a copy could not be made or renamed. */
export function copyFailure(error: unknown): string {
  const failure = apiFailure(error);
  if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Conflict) {
    return $localize`Another copy has this name.`;
  }
  if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden) {
    return $localize`You may no longer change the charts of accounts of this organization.`;
  }
  if (failure.kind === 'rate-limited') {
    return apiFailureMessage(failure);
  }
  return $localize`The copy could not be saved. Please try again in a few minutes.`;
}
