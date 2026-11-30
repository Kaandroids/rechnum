import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  linkedSignal,
  LOCALE_ID,
  signal,
  Signal,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { LinesOfBusiness, OrganizationTaxIds, SettingsService, Site, Thresholds } from '../api';
import { Session } from '../auth/session';
import { Organizations } from '../organization/organizations';
import { UiAlert, UiButton, UiDialogs, UiHeading, UiIcon } from '../ui';
import { focusOnceDrawn } from '../ui/focus';
import { lineName } from '../organization/lines-of-business';
import { LinesOfBusinessSettings } from './lines-of-business-settings';
import { SiteSettings } from './site-settings';
import { TaxIdSettings } from './tax-id-settings';
import { changedNote, isDefault, ThresholdSettings } from './threshold-settings';

/** What the page shows, loaded together: it shows all of it or says it could not. */
interface Loaded {
  thresholds: Thresholds;
  taxIds: OrganizationTaxIds;
  linesOfBusiness: LinesOfBusiness;
  sites: Site[];
}

/** The sections that open on the page. */
type Section = 'thresholds' | 'tax-ids' | 'lines' | 'sites';

/**
 * What holds for the organization, as a setup with its progress (design canvas, "Einrichtung mit
 * Fortschritt"): the thresholds an analysed invoice is judged by (#386), the tax ids (#442), the
 * lines of business (#445) and the sites (#442), each a row with what it holds, one open at a time.
 * The chart of accounts has its own page. Every member sees them; owners and admins change them, each section
 * on its own, and see what is still missing. Unsaved changes are never dropped without asking.
 */
@Component({
  selector: 'app-settings',
  imports: [
    NgTemplateOutlet,
    UiAlert,
    UiButton,
    UiHeading,
    UiIcon,
    ThresholdSettings,
    TaxIdSettings,
    LinesOfBusinessSettings,
    SiteSettings,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex flex-col gap-6',
    '(window:beforeunload)': 'warnBeforeUnload($event)',
  },
  template: `
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="flex max-w-2xl flex-col gap-2">
        <h1 id="settings-heading" uiHeading tabindex="-1" class="outline-none" i18n>Settings</h1>
        <p class="text-muted wrap-anywhere" i18n>
          What holds for {{ organizations.current()?.name }}, and what is still missing.
        </p>
      </div>
      @if (nextStep(); as step) {
        <button id="settings-next" uiButton type="button" (click)="takeStep(step)">
          @switch (step) {
            @case ('tax-ids') {
              <ng-container i18n>Enter the tax ids</ng-container>
            }
            @case ('lines') {
              <ng-container i18n>Choose lines of business</ng-container>
            }
            @case ('sites') {
              <ng-container i18n>Add the head office</ng-container>
            }
          }
        </button>
      }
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
      } @else if (done() < all) {
        <div class="flex max-w-2xl flex-col gap-3 rounded-lg border border-subtle bg-surface p-5">
          <p class="font-bold" i18n>Setup: {{ done() }} of {{ all }} done</p>
          <span
            role="progressbar"
            aria-label="Setup"
            i18n-aria-label
            aria-valuemin="0"
            [attr.aria-valuemax]="all"
            [attr.aria-valuenow]="done()"
            class="block h-1.5 overflow-hidden rounded-full bg-subtle"
          >
            <span class="block h-full rounded-full bg-ink" [style.width.%]="percentDone()"></span>
          </span>
          <p class="text-sm text-muted" i18n>
            The more complete your details, the better the analysis assigns your invoices.
          </p>
        </div>
      }

      <ul class="flex flex-col divide-y divide-subtle rounded-lg border border-subtle bg-surface">
        <!-- When an invoice needs a check: always set, rechnum's defaults until changed. -->
        <li class="flex flex-col border-l-4" [class]="bar('thresholds')">
          <div class="flex flex-wrap items-start gap-x-4 gap-y-3 px-4 py-4 sm:px-6">
            <ng-container *ngTemplateOutlet="mark; context: { done: true }" />
            <div class="flex min-w-0 flex-[1_1_14rem] flex-col gap-0.5">
              <h2 id="thresholds-heading" class="font-bold">
                <ng-container i18n>When you check an invoice</ng-container>
                <ng-container *ngTemplateOutlet="said; context: { done: true }" />
              </h2>
              <p class="text-sm">{{ thresholdsSummary() }}</p>
              @if (thresholdsNote(); as note) {
                <p class="text-sm text-muted">{{ note }}</p>
              }
            </div>
            <ng-container
              *ngTemplateOutlet="toggleButton; context: { section: 'thresholds', done: true }"
            />
          </div>
          <section
            id="thresholds-panel"
            aria-labelledby="thresholds-heading"
            class="px-4 pb-5 sm:pr-6 sm:pl-16"
            [hidden]="opened() !== 'thresholds'"
          >
            <app-threshold-settings
              [initial]="loaded.thresholds"
              (updated)="store('thresholds', $event)"
              (cancelled)="cancel('thresholds')"
            />
          </section>
        </li>

        <li class="flex flex-col border-l-4" [class]="bar('tax-ids')">
          <div class="flex flex-wrap items-start gap-x-4 gap-y-3 px-4 py-4 sm:px-6">
            <ng-container *ngTemplateOutlet="mark; context: { done: taxIdsDone() }" />
            <div class="flex min-w-0 flex-[1_1_14rem] flex-col gap-0.5">
              <h2 id="tax-ids-heading" class="font-bold">
                <ng-container i18n>Tax ids</ng-container>
                <ng-container *ngTemplateOutlet="said; context: { done: taxIdsDone() }" />
              </h2>
              @if (taxIdsDone()) {
                <p class="text-sm wrap-anywhere">{{ taxIdsSummary() }}</p>
              } @else {
                <p class="text-sm">
                  <strong class="text-attention-ink" i18n>Missing</strong> ·
                  <ng-container i18n
                    >Without them rechnum cannot tell whether an invoice is addressed to your
                    company.</ng-container
                  >
                </p>
                <!-- Not a tax id, and not missing: said beside them where it holds. -->
                @if (current()?.taxIds?.smallBusiness) {
                  <p class="text-sm text-muted" i18n>Small business (§ 19 UStG)</p>
                }
              }
            </div>
            <ng-container
              *ngTemplateOutlet="toggleButton; context: { section: 'tax-ids', done: taxIdsDone() }"
            />
          </div>
          <section
            id="tax-ids-panel"
            aria-labelledby="tax-ids-heading"
            class="px-4 pb-5 sm:pr-6 sm:pl-16"
            [hidden]="opened() !== 'tax-ids'"
          >
            <app-tax-id-settings
              [initial]="loaded.taxIds"
              (updated)="store('taxIds', $event)"
              (cancelled)="cancel('tax-ids')"
            />
          </section>
        </li>

        <li class="flex flex-col border-l-4" [class]="bar('lines')">
          <div class="flex flex-wrap items-start gap-x-4 gap-y-3 px-4 py-4 sm:px-6">
            <ng-container *ngTemplateOutlet="mark; context: { done: linesDone() }" />
            <div class="flex min-w-0 flex-[1_1_14rem] flex-col gap-0.5">
              <h2 id="lines-heading" class="font-bold">
                <ng-container i18n>Lines of business</ng-container>
                <ng-container *ngTemplateOutlet="said; context: { done: linesDone() }" />
              </h2>
              @if (linesDone()) {
                <p class="text-sm wrap-anywhere">{{ linesSummary() }}</p>
              } @else {
                <p class="text-sm">
                  <strong class="text-attention-ink" i18n>Missing</strong> ·
                  <ng-container i18n
                    >Without them the analysis proposes accounts with no regard to your
                    business.</ng-container
                  >
                </p>
              }
            </div>
            <ng-container
              *ngTemplateOutlet="toggleButton; context: { section: 'lines', done: linesDone() }"
            />
          </div>
          <section
            id="lines-panel"
            aria-labelledby="lines-heading"
            class="px-4 pb-5 sm:pr-6 sm:pl-16"
            [hidden]="opened() !== 'lines'"
          >
            <app-lines-of-business-settings
              [initial]="loaded.linesOfBusiness"
              (updated)="store('linesOfBusiness', $event)"
              (cancelled)="cancel('lines')"
            />
          </section>
        </li>

        <li class="flex flex-col border-l-4" [class]="bar('sites')">
          <div class="flex flex-wrap items-start gap-x-4 gap-y-3 px-4 py-4 sm:px-6">
            <ng-container *ngTemplateOutlet="mark; context: { done: sitesDone() }" />
            <div class="flex min-w-0 flex-[1_1_14rem] flex-col gap-0.5">
              <h2 id="sites-heading" class="font-bold">
                <ng-container i18n>Sites</ng-container>
                <ng-container *ngTemplateOutlet="said; context: { done: sitesDone() }" />
              </h2>
              @if (sitesDone()) {
                <p class="text-sm wrap-anywhere">{{ sitesSummary() }}</p>
              } @else {
                <p class="text-sm">
                  <strong class="text-attention-ink" i18n>Missing</strong> ·
                  <ng-container i18n>Add at least your head office.</ng-container>
                </p>
              }
            </div>
            <ng-container
              *ngTemplateOutlet="toggleButton; context: { section: 'sites', done: sitesDone() }"
            />
          </div>
          <section
            id="sites-panel"
            aria-labelledby="sites-heading"
            class="px-4 pb-5 sm:pr-6 sm:pl-16"
            [hidden]="opened() !== 'sites'"
          >
            <app-site-settings [initial]="loaded.sites" (updated)="store('sites', $event)" />
          </section>
        </li>
      </ul>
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

    <!-- Done or missing by shape too, not by colour alone; said with the heading. -->
    <ng-template #mark let-done="done">
      @if (done) {
        <span
          aria-hidden="true"
          class="flex size-6 shrink-0 items-center justify-center rounded-full border border-success-line bg-success-surface text-success-ink"
        >
          <ui-icon name="check" [size]="14" />
        </span>
      } @else {
        <span
          aria-hidden="true"
          class="size-6 shrink-0 rounded-full border-2 border-dashed border-attention-mark"
        ></span>
      }
    </ng-template>
    <ng-template #said let-done="done">
      <span class="sr-only"
        >,
        @if (done) {
          <ng-container i18n>done</ng-container>
        } @else {
          <ng-container i18n>missing</ng-container>
        }
      </span>
    </ng-template>
    <ng-template #toggleButton let-section="section" let-done="done">
      <button
        [id]="section + '-toggle'"
        uiButton="secondary"
        size="small"
        type="button"
        class="ml-auto"
        [attr.aria-expanded]="opened() === section"
        [attr.aria-controls]="section + '-panel'"
        [attr.aria-describedby]="section + '-heading'"
        (click)="toggle(section)"
      >
        @if (!canEdit()) {
          <ng-container i18n>Show</ng-container>
        } @else if (done) {
          <ng-container i18n>Edit</ng-container>
        } @else {
          <ng-container i18n>Set up</ng-container>
        }
      </button>
    </ng-template>
  `,
})
export class Settings {
  private readonly api = inject(SettingsService);
  protected readonly organizations = inject(Organizations);
  private readonly session = inject(Session);
  private readonly dialogs = inject(UiDialogs);
  private readonly locale = inject(LOCALE_ID);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  private readonly thresholdCard = viewChild(ThresholdSettings);
  private readonly taxIdCard = viewChild(TaxIdSettings);
  private readonly linesCard = viewChild(LinesOfBusinessSettings);
  private readonly siteCard = viewChild(SiteSettings);

  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  /** As loaded: what each section starts from. */
  protected readonly loaded = signal<Loaded | null>(null);
  /** As saved since: what the rows say. */
  protected readonly current = linkedSignal(() => this.loaded());
  protected readonly failed = signal(false);
  /** The one section open, if any. */
  protected readonly opened = signal<Section | null>(null);
  // Counts the loads: an answer for an earlier one is not shown over a later one.
  private version = 0;

  protected readonly taxIdsDone = computed(
    () => !!(this.current()?.taxIds.vatId || this.current()?.taxIds.taxNumber),
  );
  protected readonly linesDone = computed(
    () => (this.current()?.linesOfBusiness.lines.length ?? 0) > 0,
  );
  protected readonly sitesDone = computed(() => (this.current()?.sites.length ?? 0) > 0);
  /** The steps a new organization may still miss, in the order the page offers them. */
  private readonly steps: { section: Section; done: Signal<boolean> }[] = [
    { section: 'tax-ids', done: this.taxIdsDone },
    { section: 'lines', done: this.linesDone },
    { section: 'sites', done: this.sitesDone },
  ];
  /** The thresholds, done from the start, and the three steps. */
  protected readonly all = 1 + this.steps.length;
  // The thresholds are always done: rechnum's defaults are a valid choice.
  protected readonly done = computed(() => 1 + this.steps.filter((step) => step.done()).length);
  protected readonly percentDone = computed(() => (this.done() / this.all) * 100);
  /** The first step still missing, offered to those who may take it. */
  protected readonly nextStep = computed<Section | null>(() => {
    if (!this.current() || !this.canEdit()) {
      return null;
    }
    return this.steps.find((step) => !step.done())?.section ?? null;
  });

  protected readonly thresholdsSummary = computed(() => {
    const thresholds = this.current()?.thresholds;
    return thresholds
      ? $localize`${thresholds.average}:average: % on average, ${thresholds.minimum}:minimum: % for each value`
      : '';
  });
  protected readonly thresholdsNote = computed(() => {
    const thresholds = this.current()?.thresholds;
    if (!thresholds) {
      return null;
    }
    return isDefault(thresholds)
      ? $localize`rechnum's default`
      : changedNote(thresholds, this.locale);
  });
  protected readonly taxIdsSummary = computed(() => {
    const taxIds = this.current()?.taxIds;
    return [
      taxIds?.vatId ? `${$localize`VAT id`} ${taxIds.vatId}` : null,
      taxIds?.taxNumber ? `${$localize`Tax number`} ${taxIds.taxNumber}` : null,
      taxIds?.smallBusiness ? $localize`Small business (§ 19 UStG)` : null,
    ]
      .filter(Boolean)
      .join(' · ');
  });
  protected readonly linesSummary = computed(() =>
    (this.current()?.linesOfBusiness.lines ?? []).map(lineName).join(', '),
  );
  protected readonly sitesSummary = computed(() => {
    const sites = this.current()?.sites ?? [];
    // The server keeps one the head office while any is left, and lists it first.
    const head = sites.find((site) => site.headOffice) ?? sites[0];
    if (!head) {
      return '';
    }
    const place = head.city ? `${head.name}, ${head.city}` : head.name;
    const further = sites.length - 1;
    if (further === 0) {
      return place;
    }
    return further === 1
      ? `${place} · ${$localize`1 further site`}`
      : `${place} · ${$localize`${further}:count: further sites`}`;
  });

  constructor() {
    void this.load();
  }

  /**
   * Whether the page may be left (its route's guard): changes not saved would be dropped, so the
   * member is asked. Not after the session ended, when nothing could be saved anyway.
   */
  mayLeave(): boolean | Promise<boolean> {
    const open = this.opened();
    if (!this.session.authenticated() || !open || !this.dirty(open)) {
      return true;
    }
    return this.askToDiscard(open);
  }

  protected warnBeforeUnload(event: BeforeUnloadEvent): void {
    const open = this.opened();
    if (open && this.dirty(open)) {
      event.preventDefault();
    }
  }

  /** The ink bar on the left of the open row; none on the others. */
  protected bar(section: Section): string {
    return this.opened() === section ? 'border-l-ink' : 'border-l-transparent';
  }

  /** What a section saved, for its row, the marks and the progress. */
  protected store<K extends keyof Loaded>(part: K, value: Loaded[K]): void {
    this.current.update((current) => (current ? { ...current, [part]: value } : current));
  }

  // One open at a time: the open one closes first, asking while it holds unsaved changes.
  protected async toggle(section: Section): Promise<void> {
    if (await this.closeOpen()) {
      this.opened.set(this.opened() === section ? null : section);
    }
  }

  // Cancel goes with the section: focus goes to the button that opens it again.
  protected async cancel(section: Section): Promise<void> {
    if (this.opened() === section && (await this.closeOpen())) {
      this.opened.set(null);
      focusOnceDrawn(this.host, `#${section}-toggle`, this.injector);
    }
  }

  // The step opens and its first field takes focus, so the member starts there.
  protected async takeStep(step: Section): Promise<void> {
    if (this.opened() !== step) {
      if (!(await this.closeOpen())) {
        return;
      }
      this.opened.set(step);
    }
    switch (step) {
      case 'sites':
        this.siteCard()?.add();
        break;
      case 'lines':
        focusOnceDrawn(this.host, '#lines-panel [data-code]', this.injector);
        break;
      default:
        focusOnceDrawn(this.host, '#tax-ids-panel [data-field="vat-id"]', this.injector);
    }
  }

  /**
   * Resets the open section, once the member agreed to drop what it holds unsaved; true when it may
   * close. An answer counts only while the same section is still open on the same load.
   */
  private async closeOpen(): Promise<boolean> {
    const open = this.opened();
    if (!open) {
      return true;
    }
    if (this.dirty(open)) {
      const version = this.version;
      const discard = await this.askToDiscard(open);
      if (!discard || this.outdated(version) || this.opened() !== open) {
        return false;
      }
    }
    this.card(open)?.reset();
    return true;
  }

  private askToDiscard(section: Section): Promise<boolean> {
    return this.dialogs.confirm({
      tone: 'warning',
      title: $localize`Unsaved changes`,
      text: unsavedText(section),
      action: $localize`Discard changes`,
      stay: $localize`Keep editing`,
    });
  }

  private dirty(section: Section): boolean {
    return this.card(section)?.dirty() ?? false;
  }

  private card(section: Section) {
    switch (section) {
      case 'thresholds':
        return this.thresholdCard();
      case 'tax-ids':
        return this.taxIdCard();
      case 'lines':
        return this.linesCard();
      case 'sites':
        return this.siteCard();
    }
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
    this.opened.set(null);
    try {
      const [thresholds, taxIds, linesOfBusiness, sites] = await Promise.all([
        firstValueFrom(this.api.readThresholds()),
        firstValueFrom(this.api.readTaxIds()),
        firstValueFrom(this.api.readLinesOfBusiness()),
        firstValueFrom(this.api.listSites()),
      ]);
      if (!this.outdated(version)) {
        this.loaded.set({ thresholds, taxIds, linesOfBusiness, sites });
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

// A sentence of its own per section, so each language puts the section where it belongs.
function unsavedText(section: Section): string {
  switch (section) {
    case 'thresholds':
      return $localize`Your changes to when you check an invoice are not saved yet.`;
    case 'tax-ids':
      return $localize`Your changes to the tax ids are not saved yet.`;
    case 'lines':
      return $localize`Your changes to the lines of business are not saved yet.`;
    case 'sites':
      return $localize`Your changes to the sites are not saved yet.`;
  }
}
