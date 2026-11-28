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
import { ROUND_OVERLAY_PANE, UiAlert, UiButton, UiHeading, UiIcon, UiStatus } from '../ui';
import { FOCUS_OUTLINE_INSET, focusOnceDrawn } from '../ui/focus';
import { CopyNameDialog, CopyNameData } from './copy-name-dialog';
import { standardName } from './chart-format';

/**
 * The charts of accounts (#457, ADR 0055, design canvas version 182, "Kontenrahmen · eigene Seite"): rechnum's
 * standards, used as they are, and the organization's copies, the one in use marked. Every member sees them; owners and
 * admins copy a standard.
 */
@Component({
  selector: 'app-charts',
  imports: [RouterLink, UiAlert, UiButton, UiHeading, UiIcon, UiStatus],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-6' },
  template: `
    <div class="flex max-w-5xl flex-wrap items-start justify-between gap-4">
      <div class="flex max-w-2xl min-w-0 flex-1 basis-80 flex-col gap-2">
        <h1 id="charts-heading" uiHeading tabindex="-1" class="outline-none" i18n>
          Charts of accounts
        </h1>
        <p class="text-muted" i18n>
          The analysis proposes accounts from the chart your company uses. You do not change
          rechnum's standards; copy one to adapt accounts.
        </p>
      </div>
      @if (canEdit() && charts()) {
        <button id="copy-chart" uiButton type="button" class="shrink-0" (click)="copy()">
          <ui-icon name="add" [size]="16" />
          <ng-container i18n>Copy a chart</ng-container>
        </button>
      }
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
      <section aria-labelledby="standards-heading" class="flex max-w-5xl flex-col gap-2">
        <h2
          id="standards-heading"
          class="font-mono text-xs font-bold tracking-widest text-muted uppercase"
          i18n
        >
          Standards of rechnum
        </h2>
        <ul class="overflow-hidden rounded-lg border border-subtle bg-surface">
          @for (standard of charts.standards; track standard.chart) {
            <li
              class="border-t border-subtle first:border-t-0"
              [attr.data-standard]="standard.chart"
            >
              @if (standard.offered) {
                <a
                  class="flex items-center gap-4 px-4 py-3.5 hover:bg-subtle sm:px-5"
                  [class]="rowOutline"
                  [routerLink]="['/charts/standards', standard.chart]"
                  [attr.aria-label]="viewLabel(name(standard.chart))"
                >
                  <span
                    class="flex size-10 shrink-0 items-center justify-center rounded-md bg-subtle text-muted"
                  >
                    <ui-icon name="chart" [size]="20" />
                  </span>
                  <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                    <strong class="font-bold">{{ name(standard.chart) }}</strong>
                    <span class="text-sm text-muted">{{
                      describe(standard.chart, standard.accounts)
                    }}</span>
                  </span>
                  @if (inUse(standard.chart)) {
                    <ui-status tone="success" i18n>In use</ui-status>
                  }
                  <ui-icon name="expand" [size]="16" class="shrink-0 -rotate-90 text-muted" />
                </a>
              } @else {
                <div class="flex items-center gap-4 px-4 py-3.5 sm:px-5">
                  <span
                    class="flex size-10 shrink-0 items-center justify-center rounded-md bg-subtle text-muted"
                  >
                    <ui-icon name="chart" [size]="20" />
                  </span>
                  <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                    <strong class="font-bold text-muted">{{ name(standard.chart) }}</strong>
                    <span class="text-sm text-muted">{{
                      describe(standard.chart, standard.accounts)
                    }}</span>
                  </span>
                  <ui-status tone="quiet" i18n>Coming soon</ui-status>
                </div>
              }
            </li>
          }
        </ul>
      </section>
      <section aria-labelledby="copies-heading" class="flex max-w-5xl flex-col gap-2">
        <h2
          id="copies-heading"
          class="font-mono text-xs font-bold tracking-widest text-muted uppercase"
          i18n
        >
          Your copies
        </h2>
        @if (charts.copies.length) {
          <ul class="overflow-hidden rounded-lg border border-subtle bg-surface">
            @for (copy of charts.copies; track copy.id) {
              <li class="border-t border-subtle first:border-t-0">
                <a
                  class="flex items-center gap-4 px-4 py-3.5 hover:bg-subtle sm:px-5"
                  [class]="rowOutline"
                  [routerLink]="['/charts/copies', copy.id]"
                  [attr.aria-label]="(canEdit() ? adaptLabel : viewLabel)(copy.name)"
                >
                  <span
                    class="flex size-10 shrink-0 items-center justify-center rounded-md bg-subtle text-muted"
                  >
                    <ui-icon name="folder" [size]="20" />
                  </span>
                  <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                    <strong class="font-bold wrap-anywhere">{{ copy.name }}</strong>
                    <span class="text-sm text-muted">{{ copyText(copy) }}</span>
                  </span>
                  @if (copyInUse(copy.id)) {
                    <ui-status tone="success" i18n>In use</ui-status>
                  }
                  <ui-icon name="expand" [size]="16" class="shrink-0 -rotate-90 text-muted" />
                </a>
              </li>
            }
          </ul>
        } @else {
          <p class="rounded-lg border border-dashed border-line px-5 py-4 text-sm text-muted" i18n>
            No copy yet. Copy a standard to adapt accounts or add your own.
          </p>
        }
      </section>
    } @else {
      <div
        role="status"
        aria-busy="true"
        class="flex max-w-5xl flex-col gap-3 rounded-lg border border-subtle p-6"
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
  protected readonly rowOutline = FOCUS_OUTLINE_INSET;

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

  /** A copy of a standard chosen in the dialog, with a name of its own; then its page, to adapt it. */
  protected copy(): void {
    const standards = (this.charts()?.standards ?? []).map((standard) => ({
      chart: standard.chart,
      name: standardName(standard.chart),
      offered: standard.offered,
    }));
    const first = standards.find((standard) => standard.offered);
    if (!first) {
      return;
    }
    const data: CopyNameData = {
      mode: 'copy',
      of: first.name,
      name: $localize`${first.name}:chart: – copy`,
      standards,
      save: async (given, chart) => {
        try {
          const copy = await firstValueFrom(
            this.api.copyChart({ fromStandard: (chart ?? first.chart) as 'SKR03', name: given }),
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
