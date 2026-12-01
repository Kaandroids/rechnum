import { Dialog } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  afterNextRender,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  input,
  effect,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom, Observable } from 'rxjs';
import { Category, ChartAccount, ChartsService, OrganizationChart, SettingsService } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { Organizations } from '../organization/organizations';
import {
  ROUND_OVERLAY_PANE,
  UiAlert,
  UiButton,
  UiChoiceGroup,
  UiDialogs,
  UiFilterBar,
  UiFilterChip,
  UiFilterMenu,
  UiHeading,
  UiIcon,
  UiInput,
  UiMenu,
  UiMenuItem,
  UiMenuSeparator,
  UiMenuTrigger,
  UiSearchField,
  UiStatus,
  UiTag,
  UiToast,
} from '../ui';
import { FOCUS_OUTLINE_INSET } from '../ui/focus';
import { AccountDialog, AccountDialogData, AccountTextsGiven } from './account-dialog';
import {
  categoryApplies,
  categoryLabel,
  categoryTone,
  copyName,
  standardName,
} from './chart-format';
import { copyFailure } from './charts';
import { CopyNameDialog, CopyNameData } from './copy-name-dialog';

/** All accounts, a category's code, or what a copy changed or added. */
type Filter = string;

/**
 * One chart of accounts (#457, design canvas version 184): a standard of rechnum, read only, or one of the
 * organization's copies, which owners and admins adapt. Its accounts searched and filtered; an account opens under its
 * line with what the analysis reads of it.
 */
@Component({
  selector: 'app-chart-view',
  imports: [
    UiAlert,
    UiButton,
    UiChoiceGroup,
    UiFilterBar,
    UiFilterChip,
    UiFilterMenu,
    UiHeading,
    UiIcon,
    UiInput,
    UiMenu,
    UiMenuItem,
    UiMenuSeparator,
    UiMenuTrigger,
    UiSearchField,
    UiStatus,
    UiTag,
    UiToast,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5' },
  template: `
    @if (failed()) {
      <div class="flex flex-col items-start gap-3">
        <ui-alert class="max-w-2xl">{{ failed() }}</ui-alert>
        <button id="retry-chart" uiButton="secondary" type="button" (click)="retry()" i18n>
          Try again
        </button>
      </div>
    } @else if (accounts(); as accounts) {
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="flex max-w-2xl min-w-0 flex-1 basis-80 flex-col gap-2">
          <h1 id="chart-heading" uiHeading tabindex="-1" class="outline-none wrap-anywhere">
            {{ title() }}
          </h1>
          <p class="max-w-2xl text-muted">{{ lead() }}</p>
        </div>
        <div class="flex shrink-0 flex-wrap gap-2">
          @if (canEdit() && !inUse() && !copyId()) {
            <button id="use-chart" uiButton="secondary" type="button" (click)="use()" i18n>
              Use as chart of accounts
            </button>
          }
          @if (canEdit() && !copyId()) {
            <button uiButton type="button" (click)="copyChart()">
              <ui-icon name="add" [size]="16" />
              <ng-container i18n>Copy</ng-container>
            </button>
          }
          @if (editable()) {
            <button id="add-account" uiButton type="button" (click)="addAccount()">
              <ui-icon name="add" [size]="16" />
              <ng-container i18n>Add an account</ng-container>
            </button>
            <button
              id="copy-actions"
              uiButton="icon"
              type="button"
              class="border border-line bg-surface"
              [attr.aria-label]="copyActionsLabel()"
              [uiMenuTrigger]="copyActions"
            >
              <ui-icon name="more" />
            </button>
            <ui-menu #copyActions="ngMenu" edge="end" (itemSelected)="actOnCopy($event)">
              @if (!inUse()) {
                <button uiMenuItem type="button" value="use" i18n>Use as chart of accounts</button>
              }
              <button uiMenuItem type="button" value="rename" i18n>Rename</button>
              <button uiMenuItem type="button" value="copy" i18n>Copy</button>
              @if (!inUse()) {
                <hr uiMenuSeparator />
                <button uiMenuItem type="button" value="delete" class="text-danger!" i18n>
                  Delete
                </button>
              }
            </ui-menu>
          }
        </div>
      </div>
      @if (failure(); as message) {
        <ui-alert id="chart-failure" tabindex="-1" class="max-w-3xl">{{ message }}</ui-alert>
      }
      @if (!copyId()) {
        <p
          role="note"
          class="max-w-3xl rounded-lg border border-subtle bg-ground px-4 py-3 text-sm"
          i18n
        >
          The standard of rechnum cannot be changed. It is updated with rechnum's corrections. Copy
          it to adapt accounts or add your own.
        </p>
      } @else if (inUse() && editable()) {
        <p class="max-w-3xl text-sm text-muted" i18n>The chart in use cannot be deleted.</p>
      }
      <ui-filter-bar label="Search accounts" i18n-label>
        <ui-search-field
          label="Search accounts"
          i18n-label
          placeholder="Number or name"
          i18n-placeholder
          [(value)]="query"
        />
        <ui-filter-menu>
          <ui-choice-group
            label="Category"
            i18n-label
            data-part="category-filter"
            [choices]="categoryChoices()"
            [(value)]="selected"
          />
        </ui-filter-menu>
        @if (selected() !== 'ALL') {
          <ui-filter-chip chips [label]="selectedLabel()" (remove)="selected.set('ALL')" />
        }
      </ui-filter-bar>
      <div class="overflow-hidden rounded-lg border border-subtle bg-surface">
        <!-- The columns named once, on a wide screen; read out by each value's own words. -->
        <div
          aria-hidden="true"
          class="hidden items-center gap-3 border-b border-subtle bg-ground px-4 py-2.5 font-mono text-xs tracking-wider text-muted uppercase md:flex"
        >
          <span class="w-12 shrink-0" i18n>Number</span>
          <span class="flex-1" i18n="the column of the accounts' names|">Designation</span>
          <span class="w-40 shrink-0" i18n>Category</span>
          <!-- Where each line has the mark that opens it. -->
          <span class="w-4 shrink-0"></span>
        </div>
        <ul class="flex flex-col" aria-label="Accounts" i18n-aria-label>
          @for (account of shown(); track account.number) {
            <li
              class="border-t border-subtle first:border-t-0"
              [class.bg-ground]="open() === account.number"
            >
              <div class="flex items-center gap-3 px-4 py-3 hover:bg-subtle">
                <!-- The marks wrap under the name where the line is narrow, as on a phone (WCAG 1.4.10). -->
                <button
                  type="button"
                  [class]="toggleClasses"
                  [attr.aria-expanded]="open() === account.number"
                  [attr.aria-controls]="'account-' + account.number"
                  [attr.data-account]="account.number"
                  (click)="toggle(account.number)"
                >
                  <span class="w-12 shrink-0 pt-0.5 font-mono text-sm font-semibold">{{
                    account.number
                  }}</span>
                  <span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span
                      [id]="'account-name-' + account.number"
                      class="min-w-0 flex-[1_1_12rem] text-sm font-semibold wrap-anywhere group-hover:underline"
                      [class.text-muted]="account.unused"
                      [class.line-through]="account.unused"
                      >{{ account.name }}</span
                    >
                    <span class="flex flex-wrap gap-1.5">
                      <!-- Where the category has no column of its own, as on a phone. -->
                      <ui-tag class="md:hidden" [tone]="categoryTone(account.category)">{{
                        categoryLabel(account.category)
                      }}</ui-tag>
                      @if (account.automatic) {
                        <ui-status i18n>Automatic</ui-status>
                      }
                      @if (account.changed) {
                        <ui-status tone="info" i18n>Changed</ui-status>
                      }
                      @if (account.own) {
                        <ui-status tone="success" i18n>Own account</ui-status>
                      }
                      @if (account.unused) {
                        <ui-status tone="quiet" shape="ring" i18n>Not used</ui-status>
                      }
                    </span>
                  </span>
                  <span class="hidden w-40 shrink-0 md:inline">
                    <ui-tag [tone]="categoryTone(account.category)">{{
                      categoryLabel(account.category)
                    }}</ui-tag>
                  </span>
                  <ui-icon
                    name="expand"
                    [size]="16"
                    class="mt-0.5 shrink-0 text-muted transition-transform motion-reduce:transition-none"
                    [class.rotate-180]="open() === account.number"
                  />
                </button>
              </div>
              @if (open() === account.number) {
                <!-- Opened under its line, in line with the names (design canvas "Konto geöffnet",
                     Farbe 2): what the account is for, what it fits and does not fit for, how the
                     analysis reads it, and what can be done with it. -->
                <div
                  [id]="'account-' + account.number"
                  class="mx-4 mb-4 overflow-hidden rounded-lg border border-subtle bg-surface shadow-xs md:ml-19"
                >
                  <h2 class="sr-only">{{ account.number }} {{ account.name }}</h2>
                  <div class="flex gap-3 border-b border-info-line bg-info-surface px-4 py-3">
                    <span
                      class="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent text-white"
                    >
                      <ui-icon name="info" [size]="16" />
                    </span>
                    <div class="flex min-w-0 flex-col gap-1">
                      <h3 class="text-sm font-extrabold text-accent" i18n>
                        What the account is for
                      </h3>
                      <p class="max-w-prose text-sm leading-relaxed wrap-anywhere">
                        {{ account.description }}
                      </p>
                    </div>
                  </div>
                  <div class="grid gap-3 p-4 sm:grid-cols-2">
                    <div
                      class="flex min-w-0 flex-col gap-1.5 rounded-md border border-success-line bg-success-surface px-3.5 py-3"
                    >
                      <h3 class="flex items-center gap-2 text-sm font-extrabold text-success-ink">
                        <span
                          aria-hidden="true"
                          class="flex size-5 items-center justify-center rounded-full bg-success-mark text-xs text-white"
                          >✓</span
                        >
                        <ng-container i18n>Fits for</ng-container>
                        <span class="ml-auto rounded-full bg-surface px-2 font-mono text-xs">{{
                          account.fitsFor.length
                        }}</span>
                      </h3>
                      <ul class="flex flex-col text-sm">
                        @for (example of account.fitsFor; track $index) {
                          <li
                            class="border-t border-success-line py-1.5 wrap-anywhere first:border-t-0"
                          >
                            {{ example }}
                          </li>
                        } @empty {
                          <li class="text-muted">–</li>
                        }
                      </ul>
                    </div>
                    <div
                      class="flex min-w-0 flex-col gap-1.5 rounded-md border border-attention-line bg-attention-surface px-3.5 py-3"
                    >
                      <h3 class="flex items-center gap-2 text-sm font-extrabold text-attention-ink">
                        <span
                          aria-hidden="true"
                          class="flex size-5 items-center justify-center rounded-full bg-attention-mark text-xs text-white"
                          >✕</span
                        >
                        <ng-container i18n>Does not fit for</ng-container>
                        <span class="ml-auto rounded-full bg-surface px-2 font-mono text-xs">{{
                          account.notFor.length
                        }}</span>
                      </h3>
                      <ul class="flex flex-col text-sm">
                        @for (example of account.notFor; track $index) {
                          <li
                            class="border-t border-attention-line py-1.5 wrap-anywhere first:border-t-0"
                          >
                            {{ example }}
                          </li>
                        } @empty {
                          <li class="text-muted">–</li>
                        }
                      </ul>
                    </div>
                  </div>
                  <dl
                    class="grid border-t border-subtle bg-ground text-sm md:grid-cols-[2fr_1fr_1fr]"
                  >
                    <div class="flex flex-col gap-0.5 px-4 py-2.5">
                      <dt class="font-mono text-xs tracking-wider text-muted uppercase" i18n>
                        In the analysis
                      </dt>
                      <dd>{{ applies(account.category) }}</dd>
                    </div>
                    <div
                      class="flex flex-col gap-0.5 border-t border-subtle px-4 py-2.5 md:border-t-0 md:border-l"
                    >
                      <dt class="font-mono text-xs tracking-wider text-muted uppercase" i18n>
                        Automatic account
                      </dt>
                      <dd>
                        @if (account.automatic) {
                          <ng-container i18n>Yes, the VAT is in the account</ng-container>
                        } @else {
                          <ng-container i18n>No, booking key by the tax case</ng-container>
                        }
                      </dd>
                    </div>
                    <div
                      class="flex flex-col gap-0.5 border-t border-subtle px-4 py-2.5 md:border-t-0 md:border-l"
                    >
                      <dt class="font-mono text-xs tracking-wider text-muted uppercase" i18n>
                        Origin
                      </dt>
                      <dd>{{ origin(account) }}</dd>
                    </div>
                  </dl>
                  @if (editable()) {
                    <div
                      class="flex flex-wrap justify-end gap-2 border-t border-subtle px-4 py-2.5"
                    >
                      @if (account.own) {
                        <button
                          uiButton="danger-secondary"
                          size="small"
                          type="button"
                          aria-haspopup="dialog"
                          [attr.aria-describedby]="'account-name-' + account.number"
                          (click)="act(account, 'remove')"
                          i18n
                        >
                          Remove
                        </button>
                      }
                      @if (account.changed) {
                        <button
                          uiButton="secondary"
                          size="small"
                          type="button"
                          [attr.aria-describedby]="'account-name-' + account.number"
                          (click)="act(account, 'reset')"
                          i18n
                        >
                          Back to the standard
                        </button>
                      }
                      <button
                        uiButton="secondary"
                        size="small"
                        type="button"
                        [attr.aria-describedby]="'account-name-' + account.number"
                        data-action="unused"
                        (click)="act(account, 'unused')"
                      >
                        @if (account.unused) {
                          <ng-container i18n>Use again</ng-container>
                        } @else {
                          <ng-container i18n>Do not use</ng-container>
                        }
                      </button>
                      <button
                        uiButton
                        size="small"
                        type="button"
                        [attr.aria-label]="editLabel(account)"
                        (click)="edit(account)"
                        i18n
                      >
                        Edit
                      </button>
                    </div>
                  }
                </div>
              }
            </li>
          } @empty {
            <li class="px-4 py-5 text-sm text-muted" i18n>No account fits this search.</li>
          }
        </ul>
      </div>
      <p role="status" class="text-sm text-muted">{{ countLine() }}</p>
    } @else {
      <div
        role="status"
        aria-busy="true"
        class="flex flex-col gap-3 rounded-lg border border-subtle p-6"
      >
        <span class="h-3 w-2/5 rounded-full bg-subtle"></span>
        <span class="h-3 w-3/5 rounded-full bg-subtle"></span>
        <p class="text-sm text-muted" i18n>Loading the chart of accounts…</p>
      </div>
    }
    <ui-toast />
  `,
})
export class ChartView {
  private readonly api = inject(ChartsService);
  private readonly settings = inject(SettingsService);
  private readonly organizations = inject(Organizations);
  private readonly dialog = inject(Dialog);
  private readonly dialogs = inject(UiDialogs);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toast = viewChild.required(UiToast);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  /** A standard, by its route. */
  readonly chart = input<string>();
  /** One of the organization's copies, by its route. */
  readonly id = input<string>();

  protected readonly copyId = computed(() => this.id() ?? null);
  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  protected readonly editable = computed(() => this.canEdit() && !!this.copyId());
  protected readonly accounts = signal<ChartAccount[] | null>(null);
  protected readonly copyName = signal<string | null>(null);
  protected readonly copyStandard = signal<string | null>(null);
  protected readonly chartInUse = signal<OrganizationChart | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly query = signal('');
  protected readonly selected = signal<Filter>('ALL');
  protected readonly open = signal<string | null>(null);
  /** Why a change was not saved; stays until the next change, unlike the toast's confirmations. */
  protected readonly failure = signal<string | null>(null);
  protected readonly toggleClasses = `group flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-sm text-left ${FOCUS_OUTLINE_INSET}`;
  protected readonly categoryLabel = categoryLabel;
  protected readonly categoryTone = categoryTone;
  /** rechnum's categories, as the chart says them (ADR 0057). */
  protected readonly categories = signal<Category[]>([]);

  protected applies(code: string): string {
    return categoryApplies(this.categories().find((each) => each.code === code));
  }

  protected readonly title = computed(() =>
    this.copyId() ? (this.copyName() ?? '') : standardName(this.chart() ?? ''),
  );
  protected readonly inUse = computed(() => {
    const inUse = this.chartInUse();
    return this.copyId() ? inUse?.copy?.id === this.copyId() : inUse?.chart === this.chart();
  });
  protected readonly lead = computed(() =>
    !this.copyId()
      ? this.inUse()
        ? $localize`Standard of rechnum. Your company uses it: the analysis proposes accounts from this list.`
        : $localize`Standard of rechnum. Your company uses another chart of accounts.`
      : this.inUse()
        ? $localize`Your copy of ${standardName(this.copyStandard() ?? '')}:chart:. Your company uses it: what you change here holds for invoices assigned afterwards.`
        : $localize`Your copy of ${standardName(this.copyStandard() ?? '')}:chart:. Your company does not use it; changes count once you use it.`,
  );
  /** The filters as the filter menu offers them, each with how many accounts it holds. */
  protected readonly categoryChoices = computed(() =>
    this.filters().map((filter) => ({
      value: filter.value,
      label: `${filter.label} (${filter.count})`,
    })),
  );
  protected readonly selectedLabel = computed(
    () => this.filters().find((filter) => filter.value === this.selected())?.label ?? '',
  );

  protected readonly filters = computed(() => {
    const accounts = this.accounts() ?? [];
    const filters: { value: Filter; label: string }[] = [
      { value: 'ALL', label: $localize`All categories` },
      ...this.categories().map((each) => ({ value: each.code, label: categoryLabel(each.code) })),
      ...(this.copyId()
        ? [{ value: 'CHANGED_OR_OWN' as const, label: $localize`Changed or own` }]
        : []),
    ];
    return filters.map((filter) => ({
      ...filter,
      count: accounts.filter((account) => matches(account, filter.value)).length,
    }));
  });
  protected readonly shown = computed(() => {
    const query = this.query().trim().toLowerCase();
    return (this.accounts() ?? []).filter(
      (account) =>
        matches(account, this.selected()) &&
        (!query || account.number.startsWith(query) || account.name.toLowerCase().includes(query)),
    );
  });
  protected readonly countLine = computed(() => {
    const accounts = this.accounts() ?? [];
    return $localize`${this.shown().length}:shown: of ${accounts.length}:all: accounts`;
  });

  constructor() {
    // By the route's chart: going from one copy to another keeps the page and loads the other.
    // Another chart than the first one opened replaces the page: focus goes to its heading.
    effect(() => {
      this.id();
      this.chart();
      untracked(() => void this.load(this.version > 0));
    });
  }

  // Counts the loads: an answer for an earlier chart is not shown over a later one, nor an answer to a change sent
  // while it was shown.
  private version = 0;

  protected retry(): void {
    void this.load(true);
  }

  private async load(focusing = false): Promise<void> {
    const version = ++this.version;
    const outdated = () => this.destroyRef.destroyed || version !== this.version;
    this.failed.set(null);
    this.failure.set(null);
    this.accounts.set(null);
    this.open.set(null);
    const copyId = this.id();
    try {
      if (copyId) {
        const [charts, accounts, inUse] = await Promise.all([
          firstValueFrom(this.api.listCharts()),
          firstValueFrom(this.api.readCopyAccounts(copyId)),
          firstValueFrom(this.settings.readChart()),
        ]);
        const copy = charts.copies.find((each) => each.id === copyId);
        if (outdated()) {
          return;
        }
        this.categories.set(charts.categories);
        this.copyName.set(copy?.name ?? null);
        this.copyStandard.set(copy?.standard ?? null);
        this.chartInUse.set(inUse);
        this.accounts.set(accounts);
        this.focusAfterLoad(focusing);
      } else {
        const [charts, accounts, inUse] = await Promise.all([
          firstValueFrom(this.api.listCharts()),
          firstValueFrom(this.api.readStandardAccounts(this.chart() as 'SKR03')),
          firstValueFrom(this.settings.readChart()),
        ]);
        if (outdated()) {
          return;
        }
        this.categories.set(charts.categories);
        this.chartInUse.set(inUse);
        this.accounts.set(accounts);
        this.focusAfterLoad(focusing);
      }
    } catch (error) {
      if (outdated()) {
        return;
      }
      const failure = apiFailure(error);
      this.failed.set(
        failure.kind === 'rejected' && failure.status === 404
          ? $localize`This chart of accounts does not exist, or it was deleted.`
          : $localize`The chart of accounts could not be loaded. Please try again in a few minutes.`,
      );
      this.focusAfterLoad(focusing);
    }
  }

  private focusAfterLoad(focusing: boolean): void {
    if (focusing) {
      this.focusFirst(this.failed() ? '#retry-chart' : '#chart-heading');
    }
  }

  // Focus on the first of these drawn: the control acted on may be gone, and focus must not fall to the page.
  private focusFirst(...selectors: string[]): void {
    afterNextRender(
      () =>
        selectors
          .map((selector) => this.host.nativeElement.querySelector<HTMLElement>(selector))
          .find((element) => element)
          ?.focus(),
      { injector: this.injector },
    );
  }

  // Whether the page moved on since: left, or another chart loaded.
  private sending(): () => boolean {
    const version = this.version;
    this.failure.set(null);
    return () => this.destroyRef.destroyed || version !== this.version;
  }

  private fail(message: string): void {
    this.failure.set(message);
    this.focusFirst('#chart-failure');
  }

  protected toggle(number: string): void {
    this.open.update((open) => (open === number ? null : number));
  }

  protected origin(account: ChartAccount): string {
    return account.own
      ? $localize`Account of your own`
      : account.changed
        ? $localize`From the standard, changed by you`
        : $localize`From the standard ${standardName(this.copyStandard() ?? this.chart() ?? '')}:chart:`;
  }

  protected editLabel(account: ChartAccount): string {
    return $localize`Edit: ${account.number}:number: ${account.name}:name:`;
  }

  protected copyActionsLabel(): string {
    return $localize`More actions: ${this.title()}:chart:`;
  }

  /** Uses this chart: the analysis proposes accounts from it. */
  protected async use(): Promise<void> {
    const outdated = this.sending();
    try {
      const inUse = await firstValueFrom(
        this.settings.changeChart(
          this.copyId() ? { copy: this.copyId() } : { chart: this.chart() as 'SKR03' },
        ),
      );
      if (outdated()) {
        return;
      }
      this.chartInUse.set(inUse);
      // The button is gone with it.
      this.focusFirst('#chart-heading');
      this.toast().say(
        $localize`${this.title()}:chart: is in use now. The analysis proposes accounts from this chart of accounts for invoices assigned afterwards, and for an invoice with accounts once it is changed. You can assign an invoice's accounts again under “More on the invoice” (⋯) › “Assign the accounts again”.`,
      );
    } catch (error) {
      if (!outdated()) {
        this.fail(failureText(error));
      }
    }
  }

  protected copyChart(): void {
    const of = this.title();
    this.openName({
      mode: 'copy',
      of,
      name: copyName(of),
      save: async (name) => {
        try {
          const copy = await firstValueFrom(
            this.api.copyChart(
              this.copyId()
                ? { fromCopy: this.copyId(), name }
                : { fromStandard: this.chart() as 'SKR03', name },
            ),
          );
          void this.router.navigate(['/charts/copies', copy.id]);
          return true;
        } catch (error) {
          return copyFailure(error);
        }
      },
    });
  }

  protected actOnCopy(action: string): void {
    if (action === 'use') {
      void this.use();
    } else if (action === 'rename') {
      this.openName({
        mode: 'rename',
        of: this.title(),
        name: this.title(),
        save: async (name) => {
          const outdated = this.sending();
          try {
            const copy = await firstValueFrom(this.api.renameCopy(this.copyId()!, { name }));
            if (!outdated()) {
              this.copyName.set(copy.name);
            }
            return true;
          } catch (error) {
            return copyFailure(error);
          }
        },
      });
    } else if (action === 'copy') {
      this.copyChart();
    } else if (action === 'delete') {
      void this.deleteCopy();
    }
  }

  private async deleteCopy(): Promise<void> {
    const removing = await this.dialogs.confirm({
      title: $localize`Delete „${this.title()}:chart:“?`,
      text: $localize`Your changes and own accounts in it are lost. Invoices assigned already keep their accounts.`,
      action: $localize`Delete`,
    });
    const outdated = this.sending();
    if (!removing || outdated()) {
      return;
    }
    try {
      await firstValueFrom(this.api.deleteCopy(this.copyId()!));
      if (!outdated()) {
        void this.router.navigate(['/charts']);
      }
    } catch (error) {
      if (outdated()) {
        return;
      }
      const failure = apiFailure(error);
      // Another member chose it meanwhile.
      this.fail(
        failure.kind === 'rejected' && failure.status === 409
          ? $localize`The chart in use cannot be deleted.`
          : failureText(error),
      );
    }
  }

  protected act(account: ChartAccount, action: string): void {
    if (action === 'edit') {
      this.edit(account);
    } else if (action === 'unused') {
      void this.change(
        action,
        () => this.api.useAccount(this.copyId()!, account.number, { unused: !account.unused }),
        account.unused
          ? $localize`${account.number}:number: is proposed again.`
          : $localize`${account.number}:number: is no longer proposed.`,
      );
    } else if (action === 'reset') {
      void this.change(
        action,
        () => this.api.resetAccount(this.copyId()!, account.number),
        $localize`${account.number}:number: is as the standard again.`,
      );
    } else if (action === 'remove') {
      void this.remove(account);
    }
  }

  protected edit(account: ChartAccount): void {
    this.openAccount(account);
  }

  protected addAccount(): void {
    this.openAccount(null);
  }

  private async remove(account: ChartAccount): Promise<void> {
    const removing = await this.dialogs.confirm({
      title: $localize`Remove account ${account.number}:number:?`,
      text: $localize`The analysis no longer proposes it. Invoices that use it keep it as it is.`,
      action: $localize`Remove`,
    });
    const outdated = this.sending();
    if (!removing || outdated()) {
      return;
    }
    try {
      await firstValueFrom(this.api.removeAccount(this.copyId()!, account.number));
      if (outdated()) {
        return;
      }
      const shown = this.shown();
      const at = shown.findIndex((each) => each.number === account.number);
      const neighbour = shown[at + 1] ?? shown[at - 1];
      this.accounts.update((accounts) =>
        (accounts ?? []).filter((each) => each.number !== account.number),
      );
      // Its line is gone: on to the next one.
      this.focusFirst(
        ...(neighbour ? [`[data-account="${neighbour.number}"]`] : []),
        '#add-account',
      );
      this.toast().say($localize`${account.number}:number: is removed.`);
    } catch (error) {
      if (!outdated()) {
        this.fail(failureText(error));
      }
    }
  }

  // Sends a change of an account; the answer is the account as the copy reads it now.
  private async change(
    action: string,
    send: () => Observable<ChartAccount>,
    said: string,
  ): Promise<void> {
    const outdated = this.sending();
    try {
      const account = await firstValueFrom(send());
      if (outdated()) {
        return;
      }
      this.replace(account);
      // The button pressed, while it is still drawn; else its line, unless the filter no longer shows
      // it either.
      this.focusFirst(
        `#account-${account.number} [data-action="${action}"]`,
        `[data-account="${account.number}"]`,
        '#add-account',
      );
      this.toast().say(said);
    } catch (error) {
      if (!outdated()) {
        this.fail(failureText(error));
      }
    }
  }

  private replace(account: ChartAccount): void {
    this.accounts.update((accounts) => {
      const others = (accounts ?? []).filter((each) => each.number !== account.number);
      return [...others, account].sort((a, b) => a.number.localeCompare(b.number));
    });
  }

  private openName(data: CopyNameData): void {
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

  private openAccount(account: ChartAccount | null): void {
    const data: AccountDialogData = {
      account,
      chart: this.title(),
      categories: this.categories(),
      save: async (texts: AccountTextsGiven) => {
        const outdated = this.sending();
        try {
          const saved = await firstValueFrom(
            account
              ? this.api.changeAccount(this.copyId()!, account.number, {
                  name: texts.name,
                  category: texts.category,
                  description: texts.description,
                  fitsFor: texts.fitsFor,
                  notFor: texts.notFor,
                })
              : this.api.addAccount(this.copyId()!, texts),
          );
          if (!outdated()) {
            this.replace(saved);
            this.open.set(saved.number);
            this.toast().say(
              account
                ? $localize`Saved. The analysis reads ${saved.number}:number: anew.`
                : $localize`${saved.number}:number: is added.`,
            );
          }
          return true;
        } catch (error) {
          const failure = apiFailure(error);
          return failure.kind === 'rejected' && failure.status === 409
            ? $localize`This copy has this account number already.`
            : failureText(error);
        }
      },
    };
    this.dialog.open(AccountDialog, {
      data,
      ariaModal: true,
      ariaLabelledBy: 'account-dialog-title',
      autoFocus: '[data-initial-focus]',
      restoreFocus: true,
      backdropClass: 'bg-ink/45',
      panelClass: ROUND_OVERLAY_PANE,
      maxWidth: 'none',
    });
  }
}

function matches(account: ChartAccount, filter: Filter): boolean {
  return filter === 'ALL'
    ? true
    : filter === 'CHANGED_OR_OWN'
      ? account.changed || account.own
      : account.category === filter;
}

function failureText(error: unknown): string {
  const failure = apiFailure(error);
  if (failure.kind === 'rejected' && failure.status === 403) {
    return $localize`You may no longer change the charts of accounts of this organization.`;
  }
  if (failure.kind === 'rejected' && failure.status === 404) {
    return $localize`This copy or account no longer exists. Please load the page again.`;
  }
  if (failure.kind === 'rejected' && failure.status === 400) {
    return $localize`rechnum could not take these texts. Please check them.`;
  }
  if (failure.kind === 'rate-limited') {
    return apiFailureMessage(failure);
  }
  return $localize`The change could not be saved. Please try again in a few minutes.`;
}
