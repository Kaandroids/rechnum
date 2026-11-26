import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  LinesOfBusiness,
  OrganizationChart,
  OrganizationTaxIds,
  SettingsService,
  Site,
  Thresholds,
} from '../api';
import { Organizations } from '../organization/organizations';
import { UiAlert, UiButton, UiHeading } from '../ui';
import { focusOnceDrawn } from '../ui/focus';
import { ChartSettings } from './chart-settings';
import { LinesOfBusinessSettings } from './lines-of-business-settings';
import { SiteSettings } from './site-settings';
import { TaxIdSettings } from './tax-id-settings';
import { ThresholdSettings } from './threshold-settings';

/** What the page shows, loaded together: it shows all of it or says it could not. */
interface Loaded {
  thresholds: Thresholds;
  taxIds: OrganizationTaxIds;
  chart: OrganizationChart;
  linesOfBusiness: LinesOfBusiness;
  sites: Site[];
}

/**
 * What holds for the organization (design canvas version 164, "Einstellungen"): the thresholds an
 * analysed invoice is judged by (#386), the tax ids (#442), the chart of accounts and the lines of
 * business (#445) and the sites (#442). Every member sees
 * them; owners and admins change them, each section on its own.
 */
@Component({
  selector: 'app-settings',
  imports: [
    UiAlert,
    UiButton,
    UiHeading,
    ThresholdSettings,
    TaxIdSettings,
    ChartSettings,
    LinesOfBusinessSettings,
    SiteSettings,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-6' },
  template: `
    <div class="flex max-w-2xl flex-col gap-2">
      <h1 id="settings-heading" uiHeading tabindex="-1" class="outline-none" i18n>Settings</h1>
      <p class="text-muted" i18n>
        What holds for {{ organizations.current()?.name }}: when an analysed invoice needs your
        action, and your company with its tax ids, chart of accounts, lines of business and sites.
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
    } @else if (loaded(); as loaded) {
      @if (!canEdit()) {
        <!-- Why the page offers nothing to change. -->
        <ui-alert class="max-w-2xl" tone="info" i18n>
          Only owners and administrators can change the settings. You see what holds.
        </ui-alert>
      }
      <app-threshold-settings [initial]="loaded.thresholds" />
      <app-tax-id-settings [initial]="loaded.taxIds" />
      <app-chart-settings [initial]="loaded.chart" />
      <app-lines-of-business-settings [initial]="loaded.linesOfBusiness" />
      <app-site-settings [initial]="loaded.sites" />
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
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  protected readonly loaded = signal<Loaded | null>(null);
  protected readonly failed = signal(false);
  // Counts the loads: an answer for an earlier one is not shown over a later one.
  private version = 0;

  constructor() {
    void this.load();
  }

  // The button goes while it is pressed: what failed, or the settings now there, take focus.
  protected async retry(): Promise<void> {
    const version = this.version + 1;
    await this.load();
    if (!this.outdated(version)) {
      focusOnceDrawn(
        this.host,
        this.failed() ? '#settings-retry' : '#settings-heading',
        this.injector,
      );
    }
  }

  private async load(): Promise<void> {
    const version = ++this.version;
    this.failed.set(false);
    this.loaded.set(null);
    try {
      const [thresholds, taxIds, chart, linesOfBusiness, sites] = await Promise.all([
        firstValueFrom(this.api.readThresholds()),
        firstValueFrom(this.api.readTaxIds()),
        firstValueFrom(this.api.readChart()),
        firstValueFrom(this.api.readLinesOfBusiness()),
        firstValueFrom(this.api.listSites()),
      ]);
      if (!this.outdated(version)) {
        this.loaded.set({ thresholds, taxIds, chart, linesOfBusiness, sites });
      }
    } catch {
      if (!this.outdated(version)) {
        this.failed.set(true);
      }
    }
  }

  private outdated(version: number): boolean {
    return this.destroyRef.destroyed || version !== this.version;
  }
}
