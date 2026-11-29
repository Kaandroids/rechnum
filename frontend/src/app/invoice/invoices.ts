import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { HttpStatusCode } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  Injector,
  LOCALE_ID,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { InvoiceCounts, InvoicesService, InvoiceSummary } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import {
  Choice,
  UiAlert,
  UiButton,
  UiChoiceGroup,
  UiFilterBar,
  UiFilterChip,
  UiFilterMenu,
  UiHeading,
  UiIcon,
  UiSearchField,
  UiSegment,
  UiSegmented,
  UiStatus,
} from '../ui';
import { FOCUS_OUTLINE, FOCUS_OUTLINE_INSET } from '../ui/focus';
import { Organizations } from '../organization/organizations';
import { calendarDay, kindLabel, money } from './invoice-format';
import {
  dueLines,
  Payment,
  PAYMENTS,
  paymentLabel,
  sumText,
  taxCaseLabel,
  taxTag,
} from './invoice-list';
import { InvoiceWindow, InvoiceWindowResult, openInvoiceWindow } from './invoice-window';

type View = 'ALL' | 'ACTION_NEEDED';
type Currency = 'EUR' | 'OTHER';

/** What the list is narrowed to besides the view and the search (#429); '' where nothing. */
interface Filters {
  taxCase: string;
  payment: Payment | '';
  currency: Currency | '';
}

const NO_FILTERS: Filters = { taxCase: '', payment: '', currency: '' };

const VIEWS: readonly View[] = ['ALL', 'ACTION_NEEDED'];
const PAGE_SIZE = 50;
const SEARCH_DELAY_MS = 300;
// The longest term the server takes.
const MAX_QUERY_LENGTH = 200;

/** Where the next page begins. */
interface Cursor {
  arrivedAt: string;
  documentId: string;
}

/**
 * The invoices the analysis read in the documents of the inbox (#346, design canvas version 121,
 * "Rechnungen · Liste"), newest document first. Each stays linked to its document.
 */
@Component({
  selector: 'app-invoices',
  imports: [
    RouterLink,
    UiAlert,
    UiButton,
    UiChoiceGroup,
    UiFilterChip,
    UiFilterMenu,
    UiFilterBar,
    UiHeading,
    UiIcon,
    UiSearchField,
    UiSegment,
    UiSegmented,
    UiStatus,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5' },
  template: `
    <div class="flex max-w-2xl flex-col gap-2">
      <h1 uiHeading i18n>Invoices</h1>
      <p class="text-muted" i18n>
        Invoices rechnum recognised in the documents of the inbox. Each invoice stays linked to its
        document.
      </p>
    </div>

    <ui-filter-bar label="Search invoices" i18n-label>
      <ui-segmented label="View" i18n-label [hideLabel]="true">
        @for (each of views; track each) {
          <button [uiSegment]="view() === each" (click)="pick(each)">
            {{ viewLabel(each) }}
            @if (counts(); as counts) {
              <!-- With a search, how many match in each view. -->
              <span class="font-mono text-xs">{{ countOf(counts, each) }}</span>
            }
          </button>
        }
      </ui-segmented>
      <ui-search-field
        label="Search sender or number"
        i18n-label
        placeholder="Search…"
        i18n-placeholder
        [maxLength]="MAX_QUERY_LENGTH"
        [value]="query()"
        (valueChange)="type($event)"
      />
      <!-- Each choice with how many it would find in the view, with the other filters as they are. -->
      <ui-filter-menu>
        <ui-choice-group
          label="Tax case"
          i18n-label
          [choices]="taxCaseChoices()"
          [value]="filters().taxCase"
          (valueChange)="filter({ taxCase: $event })"
        />
        <ui-choice-group
          label="Payment"
          i18n-label
          [choices]="paymentChoices()"
          [value]="filters().payment"
          (valueChange)="filter({ payment: $any($event) })"
        />
        <ui-choice-group
          label="Currency"
          i18n-label
          [choices]="currencyChoices()"
          [value]="filters().currency"
          (valueChange)="filter({ currency: $any($event) })"
        />
      </ui-filter-menu>
      @for (chip of chips(); track chip.label) {
        <ui-filter-chip chips [label]="chip.label" (remove)="chip.remove()" />
      }
      @if (chips().length > 1) {
        <button chips uiButton="text" size="small" type="button" (click)="clearFilters()" i18n>
          Remove all filters
        </button>
      }
    </ui-filter-bar>

    <section
      id="invoices"
      tabindex="-1"
      [attr.aria-label]="listLabel()"
      class="@container overflow-hidden rounded-lg border border-subtle bg-surface"
      [class]="focusOutline"
    >
      <!-- What a view or a further page brought, for those who cannot see the list change. -->
      <p role="status" class="sr-only">{{ listStatus() }}</p>
      @if (failed()) {
        <div class="flex flex-col items-start gap-3 p-6 sm:p-8">
          <ui-alert class="self-stretch">{{ failureMessage() }}</ui-alert>
          <button
            id="invoices-retry"
            uiButton="secondary"
            size="small"
            type="button"
            (click)="retry()"
            i18n
          >
            Try again
          </button>
        </div>
      } @else if (invoices(); as invoices) {
        @if (invoices.length === 0) {
          <div
            id="invoices-empty"
            tabindex="-1"
            class="flex flex-col gap-2 p-6 outline-none sm:p-10"
          >
            @if (searching()) {
              <p class="font-extrabold" i18n>No invoices found</p>
              @if (chips().length > 0) {
                <p class="max-w-xl text-sm text-muted" i18n>
                  No invoice in this view matches the search and the filters.
                </p>
              } @else {
                <p class="max-w-xl text-sm text-muted" i18n>
                  No invoice in this view matches the search.
                </p>
              }
              <button
                uiButton="secondary"
                size="small"
                type="button"
                class="mt-2 self-start"
                (click)="resetSearch()"
              >
                <!-- Says what it takes off: the filters too, where they are on. -->
                @if (chips().length > 0) {
                  <ng-container i18n>Reset search and filters</ng-container>
                } @else {
                  <ng-container i18n>Reset search</ng-container>
                }
              </button>
            } @else if (view() === 'ACTION_NEEDED') {
              <p class="font-extrabold" i18n>No action needed</p>
              <p class="max-w-xl text-sm text-muted" i18n>
                Invoices with a value to check appear here.
              </p>
            } @else {
              <p class="font-extrabold" i18n>No invoices yet</p>
              <p class="max-w-xl text-sm text-muted">
                @if (canUpload()) {
                  <ng-container i18n
                    >Invoices come about by themselves: upload documents in the inbox, rechnum
                    analyses them and records each invoice it finds.</ng-container
                  >
                } @else {
                  <ng-container i18n
                    >Invoices come about by themselves: as soon as documents in the inbox are
                    analysed, each invoice found appears here.</ng-container
                  >
                }
              </p>
              <a uiButton="secondary" size="small" routerLink="/inbox" class="mt-2 self-start" i18n>
                Go to the inbox
              </a>
            }
          </div>
        } @else {
          <!-- The columns named once, on a wide screen; read out by each value's own words. -->
          <div
            aria-hidden="true"
            class="hidden items-center gap-x-4 border-b border-subtle bg-ground px-5 py-2.5 font-mono text-xs tracking-wider text-muted uppercase @3xl:grid"
            [class]="columns"
          >
            <span class="pl-13" i18n>Invoice</span>
            <span class="text-right" i18n>Tax case</span>
            <span i18n>Date</span>
            <span i18n>Due or paid</span>
            <span class="text-right" i18n>Amount</span>
            <span i18n>Status</span>
          </div>
          <ul>
            @for (invoice of invoices; track invoice.id) {
              <li
                [id]="'invoice-' + invoice.id"
                tabindex="-1"
                class="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-subtle px-4 py-3.5 first:border-t-0 hover:bg-subtle sm:px-5 @3xl:grid"
                [class]="focusOutline + ' ' + columns"
              >
                <button
                  type="button"
                  aria-haspopup="dialog"
                  class="flex min-w-0 flex-1 basis-64 cursor-pointer items-center gap-3 rounded-md text-left"
                  [class]="buttonOutline"
                  (click)="open(invoice)"
                >
                  <span
                    class="flex size-10 shrink-0 items-center justify-center rounded-md bg-subtle text-muted"
                  >
                    <ui-icon name="invoice" [size]="20" />
                  </span>
                  <span class="flex min-w-0 flex-col gap-0.5">
                    <span class="font-bold wrap-anywhere">{{ sender(invoice) }}</span>
                    <span class="text-sm text-muted wrap-anywhere">{{
                      kindAndNumber(invoice)
                    }}</span>
                  </span>
                </button>
                <!-- In a column of its own, right-aligned, so every tag ends on one line; none for
                     regular taxation. On a phone the row wraps: each value as wide as it is, an
                     empty tag taking no room. -->
                <span class="flex shrink-0 empty:hidden @3xl:justify-end @3xl:empty:flex">
                  @if (tag(invoice); as tag) {
                    <span
                      class="inline-flex min-h-6 items-center rounded-sm border border-line bg-ground px-2 py-0.5 text-right text-xs font-bold"
                      >{{ tag }}</span
                    >
                  }
                </span>
                <span class="shrink-0 text-sm text-muted">
                  @if (invoice.invoiceDate) {
                    <span class="sr-only" i18n>Invoice date</span>
                    {{ day(invoice.invoiceDate) }}
                  } @else {
                    <ng-container i18n>No date</ng-container>
                  }
                </span>
                <span class="flex shrink-0 flex-col gap-0.5 text-sm tabular-nums">
                  @for (line of due(invoice); track $index) {
                    <span
                      [class.font-bold]="line.tone === 'urgent' || line.tone === 'late'"
                      [class.text-attention-ink]="line.tone === 'urgent'"
                      [class.text-danger-ink]="line.tone === 'late'"
                      [class.text-muted]="line.tone === 'small' || line.tone === 'plain'"
                      [class.text-xs]="line.tone === 'small'"
                    >
                      @if (line.label) {
                        <!-- Shown on a phone, where no column head says what the date is. -->
                        <span class="@3xl:sr-only">{{ line.label }} </span>
                      }
                      @if (line.spoken) {
                        <span aria-hidden="true">{{ line.text }}</span>
                        <span class="sr-only">{{ line.spoken }}</span>
                      } @else {
                        {{ line.text }}
                      }
                    </span>
                  }
                </span>
                <span
                  class="ml-auto flex shrink-0 flex-col items-end text-right text-sm font-bold tabular-nums @3xl:ml-0"
                >
                  @if (invoice.gross === null || invoice.gross === undefined) {
                    <span aria-hidden="true">–</span>
                    <span class="sr-only" i18n>no amount</span>
                  } @else {
                    <span>{{ gross(invoice) }}</span>
                  }
                  @if (invoice.gross !== null && invoice.gross !== undefined && !invoice.currency) {
                    <!-- Under the amount, so the column keeps its width: such as "$", which could be
                         several currencies. -->
                    <span class="text-xs font-normal text-muted" i18n>currency unclear</span>
                  }
                </span>
                <span class="shrink-0">
                  @if (invoice.checked) {
                    <ui-status tone="success" i18n>Checked</ui-status>
                  } @else if (invoice.status === 'ACTION_NEEDED') {
                    <ui-status tone="attention" i18n>Action needed</ui-status>
                  } @else {
                    <ui-status i18n>To check</ui-status>
                  }
                </span>
              </li>
            }
          </ul>
        }
        @if (next() !== null) {
          <div class="flex flex-col items-center gap-3 border-t border-subtle px-4 py-5 sm:px-5">
            @if (moreFailure(); as message) {
              <ui-alert class="self-stretch">{{ message }}</ui-alert>
            }
            <!-- Stays when loading fails, so focus stays on it to try again. -->
            <button
              uiButton="secondary"
              size="small"
              type="button"
              [attr.aria-disabled]="loadingMore() || null"
              (click)="loadMore()"
              i18n
            >
              Load more invoices
            </button>
          </div>
        }
        @if (sum(); as sum) {
          <p class="border-t border-subtle px-4 py-3 text-sm text-muted sm:px-5">
            <strong class="text-ink">{{ sum }}</strong>
            <ng-container i18n
              >· gross, credits and corrections taken off; over all invoices found, also those not
              loaded yet</ng-container
            >
          </p>
        }
      } @else {
        <ul aria-hidden="true">
          @for (width of skeletons; track $index) {
            <li
              class="flex items-center gap-3 border-t border-subtle px-4 py-3.5 first:border-t-0 sm:px-5"
            >
              <span class="size-10 shrink-0 rounded-md bg-subtle"></span>
              <span class="flex flex-1 flex-col gap-2">
                <span class="h-3 rounded-full bg-subtle" [style.width]="width"></span>
                <span class="h-3 w-24 rounded-full bg-subtle"></span>
              </span>
            </li>
          }
        </ul>
        <p class="border-t border-subtle px-4 py-3 text-sm text-muted sm:px-5" i18n>
          Loading invoices…
        </p>
      }
    </section>
  `,
})
export class Invoices {
  private readonly api = inject(InvoicesService);
  private readonly dialog = inject(Dialog);
  private readonly organizations = inject(Organizations);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly locale = inject(LOCALE_ID);

  protected readonly views = VIEWS;
  protected readonly skeletons = ['48%', '36%', '55%', '42%'];
  protected readonly focusOutline = FOCUS_OUTLINE_INSET;
  // The columns where the list is wide enough for them, the same for the head and each row, so they
  // line up; narrower, as on a tablet or zoomed in, a row wraps instead of being cut off.
  protected readonly columns =
    '@3xl:grid-cols-[minmax(0,1fr)_7.5rem_5.75rem_9.25rem_6.5rem_7.75rem] @3xl:gap-x-3';
  protected readonly buttonOutline = FOCUS_OUTLINE;
  protected readonly MAX_QUERY_LENGTH = MAX_QUERY_LENGTH;
  // Only those who may upload are asked to.
  protected readonly canUpload = computed(() => this.organizations.can('EDIT_DOCUMENTS'));

  protected readonly view = signal<View>('ALL');
  protected readonly filters = signal<Filters>(NO_FILTERS);
  protected readonly invoices = signal<InvoiceSummary[] | null>(null);
  protected readonly next = signal<Cursor | null>(null);
  protected readonly counts = signal<InvoiceCounts | null>(null);
  protected readonly loading = signal(false);
  protected readonly loadingMore = signal(false);
  protected readonly failed = signal(false);
  protected readonly failureMessage = signal('');
  protected readonly moreFailure = signal<string | null>(null);
  protected readonly listStatus = signal('');

  /** What the member has typed… */
  protected readonly query = signal('');
  /** …and the search the list shows, taken from it when it is sent (ADR 0036: in the body). */
  private readonly applied = signal<string | null>(null);
  protected readonly searching = computed(() => this.applied() !== null || this.chips().length > 0);

  /** The filters on, each a chip that takes it off. */
  protected readonly chips = computed(() => {
    const filters = this.filters();
    const chips: { label: string; remove: () => void }[] = [];
    if (filters.taxCase) {
      chips.push({
        label: $localize`Tax case: ${taxCaseLabel(filters.taxCase)}:taxCase:`,
        remove: () => this.filter({ taxCase: '' }),
      });
    }
    if (filters.payment) {
      chips.push({
        label: $localize`Payment: ${paymentLabel(filters.payment)}:payment:`,
        remove: () => this.filter({ payment: '' }),
      });
    }
    if (filters.currency) {
      chips.push({
        label: $localize`Currency: ${this.currencyLabel(filters.currency)}:currency:`,
        remove: () => this.filter({ currency: '' }),
      });
    }
    return chips;
  });

  // The tax cases the server counted, as it derives them: a new one is offered as soon as it exists.
  protected readonly taxCaseChoices = computed(() => {
    const counted = this.counts()?.taxCases ?? {};
    const chosen = this.filters().taxCase;
    const taxCases = Object.keys(counted);
    return this.choices(
      chosen && !taxCases.includes(chosen) ? [...taxCases, chosen] : taxCases,
      taxCaseLabel,
      (taxCase) => counted[taxCase],
    );
  });
  protected readonly paymentChoices = computed(() =>
    this.choices(PAYMENTS, paymentLabel, (payment) => this.counts()?.payments[payment]),
  );
  protected readonly currencyChoices = computed(() =>
    this.choices(
      ['EUR', 'OTHER'] as Currency[],
      (currency) => this.currencyLabel(currency),
      (currency) => this.counts()?.currencies[currency],
    ),
  );

  /** What the invoices found come to, as the server counted them; none while they load. */
  protected readonly sum = computed(() => {
    const counts = this.counts();
    const found = counts ? this.countOf(counts, this.view()) : 0;
    return counts && found > 0 ? sumText(found, counts.sums, this.locale) : null;
  });
  private readonly searchField = viewChild.required(UiSearchField);
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  // Counts the lists asked for: an answer for an earlier one is not shown under a later one.
  private version = 0;
  private countsVersion = 0;

  private window: DialogRef<InvoiceWindowResult, InvoiceWindow> | null = null;

  constructor() {
    void this.reload();
    void this.loadCounts();
    this.destroyRef.onDestroy(() => clearTimeout(this.searchTimer));
    // The window lives outside the page: when the session ends or the organization changes, it goes
    // with the page, so no invoice of the one before stays on screen.
    this.destroyRef.onDestroy(() => this.window?.close());
  }

  /** Opens the invoice in its window; focus comes back to its row when it closes. */
  protected open(invoice: InvoiceSummary): void {
    const ref = (this.window = openInvoiceWindow(this.dialog, invoice));
    // Taken now: the CDK lets go of the component once the window closes.
    const window = ref.componentInstance;
    ref.closed.subscribe((done) => {
      this.window = null;
      // A value changed in it may change its status, number or sender here (#352).
      if (window?.changed() && !this.destroyRef.destroyed) {
        void this.loadCounts();
        void this.reload();
        if (done?.discarded) {
          // Its row, where focus came back, goes with the reload: focus waits on the list.
          this.focus('invoices');
        }
      }
    });
  }

  protected viewLabel(view: View): string {
    switch (view) {
      case 'ALL':
        return $localize`:invoice view|All invoices:All`;
      case 'ACTION_NEEDED':
        return $localize`Action needed`;
    }
  }

  protected listLabel(): string {
    return $localize`Invoices: ${this.viewLabel(this.view())}:view:`;
  }

  protected tag(invoice: InvoiceSummary): string | null {
    return taxTag(invoice.taxCase);
  }

  protected due(invoice: InvoiceSummary) {
    return dueLines(invoice, this.locale);
  }

  protected gross(invoice: InvoiceSummary): string {
    // The currency not read: the number alone here, said under it.
    return money(invoice.gross ?? 0, invoice.currency, this.locale);
  }

  /** Narrows the list by one filter, or takes it off with ''; the counts follow. */
  protected filter(change: Partial<Filters>): void {
    this.filters.set({ ...this.filters(), ...change });
    // The counts and the sum of the filters before are not those of these.
    this.counts.set(null);
    void this.reload();
    void this.loadCounts();
  }

  protected clearFilters(): void {
    this.filters.set(NO_FILTERS);
    this.counts.set(null);
    void this.reload();
    void this.loadCounts();
    // The button goes with the chips: focus moves to the Filter button.
    afterNextRender(
      () => globalThis.document.querySelector<HTMLElement>('ui-filter-menu button')?.focus(),
      { injector: this.injector },
    );
  }

  private currencyLabel(currency: Currency): string {
    return currency === 'EUR'
      ? $localize`:currency filter:Euro`
      : $localize`:currency filter:Other or unclear`;
  }

  // A filter's choices, "All" first, each with how many it would find.
  private choices<T extends string>(
    values: T[],
    label: (value: T) => string,
    count: (value: T) => number | undefined,
  ): Choice[] {
    return [
      { value: '', label: $localize`:filter choice:All` },
      ...values.map((value) => {
        const found = count(value);
        return { value, label: found === undefined ? label(value) : `${label(value)} (${found})` };
      }),
    ];
  }

  protected countOf(counts: InvoiceCounts, view: View): number {
    return view === 'ALL' ? counts.all : counts.actionNeeded;
  }

  protected sender(invoice: InvoiceSummary): string {
    return invoice.sender ?? $localize`Sender not found`;
  }

  protected day(day: string): string {
    return calendarDay(day, this.locale);
  }

  protected kindAndNumber(invoice: InvoiceSummary): string {
    const kind = kindLabel(invoice.kind) ?? $localize`:kind of document:Invoice`;
    return invoice.number
      ? $localize`${kind}:kind: · ${invoice.number}:number:`
      : $localize`${kind}:kind: without a number`;
  }

  protected pick(view: View): void {
    if (view !== this.view()) {
      this.view.set(view);
      // The sum and the filters' counts of the view before are not those of this one.
      this.counts.set(null);
      void this.reload();
      // The filters' counts and the sum are those of the view shown.
      void this.loadCounts();
    }
  }

  /** Typing waits a moment before it searches, so not every key sends a request. */
  protected type(value: string): void {
    this.query.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      // Moved on into the list meanwhile: it goes with the old result, so focus waits on the list.
      const inList = globalThis.document
        .getElementById('invoices')
        ?.contains(globalThis.document.activeElement);
      this.search();
      if (inList) {
        this.focus('invoices');
      }
    }, SEARCH_DELAY_MS);
  }

  /** Back to the whole view; the button goes with the search, so focus moves to the search field. */
  protected resetSearch(): void {
    this.query.set('');
    this.filters.set(NO_FILTERS);
    this.search();
    afterNextRender(() => this.searchField().focus(), { injector: this.injector });
  }

  // The button goes with the failure as soon as loading starts, so it cannot be pressed twice.
  protected async retry(): Promise<void> {
    // The button goes with the failure while the list loads: focus waits on the list, then moves
    // to what came, or back to the button if it failed again. Never to the page.
    this.focus('invoices');
    void this.loadCounts();
    await this.reload();
    if (this.destroyRef.destroyed) {
      return;
    }
    const first = this.invoices()?.[0];
    this.focus(this.failed() ? 'invoices-retry' : first ? `invoice-${first.id}` : 'invoices-empty');
  }

  protected async loadMore(): Promise<void> {
    const before = this.next();
    if (this.loadingMore() || before === null) {
      return;
    }
    const shown = this.invoices()?.length ?? 0;
    const version = this.version;
    this.loadingMore.set(true);
    this.moreFailure.set(null);
    try {
      const page = await firstValueFrom(this.list(before));
      if (this.outdated(version)) {
        return;
      }
      this.invoices.set([...(this.invoices() ?? []), ...page.invoices]);
      this.next.set(cursor(page.nextArrivedAt, page.nextDocumentId));
      this.listStatus.set($localize`More invoices loaded: ${page.invoices.length}:count:.`);
      // The button goes with the last page: focus moves on to the first invoice it brought.
      if (this.next() === null) {
        const invoices = this.invoices() ?? [];
        const target = invoices[shown] ?? invoices.at(-1);
        this.focus(target ? `invoice-${target.id}` : 'invoices');
      }
    } catch (error) {
      if (!this.outdated(version)) {
        this.moreFailure.set(apiFailureMessage(apiFailure(error)));
      }
    } finally {
      if (!this.outdated(version)) {
        this.loadingMore.set(false);
      }
    }
  }

  private search(): void {
    clearTimeout(this.searchTimer);
    // As typed, spaces included, as the inbox searches; nothing when blank.
    const query = this.query();
    this.applied.set(query.trim() ? query : null);
    // The counts of the search before are not those of this one.
    this.counts.set(null);
    void this.reload();
    void this.loadCounts();
  }

  /** The newest page of the view chosen, from the start. */
  private async reload(): Promise<void> {
    const version = ++this.version;
    this.loading.set(true);
    this.failed.set(false);
    this.invoices.set(null);
    this.next.set(null);
    this.moreFailure.set(null);
    this.loadingMore.set(false);
    this.listStatus.set($localize`Loading invoices…`);
    try {
      const page = await firstValueFrom(this.list());
      if (this.outdated(version)) {
        return;
      }
      this.invoices.set(page.invoices);
      this.next.set(cursor(page.nextArrivedAt, page.nextDocumentId));
      this.listStatus.set(
        page.invoices.length === 0
          ? this.emptyStatus()
          : page.nextArrivedAt
            ? // A page, not all of them: the view's count stands on its tab.
              $localize`First ${page.invoices.length}:count: invoices shown, more can be loaded`
            : page.invoices.length === 1
              ? $localize`1 invoice`
              : $localize`${page.invoices.length}:count: invoices`,
      );
    } catch (error) {
      if (this.outdated(version)) {
        return;
      }
      const failure = apiFailure(error);
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden) {
        // No longer allowed, e.g. after a change of role: the permissions reload and the navigation
        // leaves the page out.
        await this.organizations.selectAny().catch(() => undefined);
        if (this.outdated(version)) {
          return;
        }
      }
      this.failureMessage.set(
        failure.kind === 'rate-limited'
          ? apiFailureMessage(failure)
          : $localize`The invoices could not be loaded. Please try again in a few minutes.`,
      );
      this.failed.set(true);
      this.listStatus.set('');
    } finally {
      if (!this.outdated(version)) {
        this.loading.set(false);
      }
    }
  }

  /** As the empty list says it, so what is read out matches what is shown. */
  private emptyStatus(): string {
    if (this.searching()) {
      return $localize`No invoices found`;
    }
    return this.view() === 'ACTION_NEEDED'
      ? $localize`No action needed`
      : $localize`No invoices yet`;
  }

  private async loadCounts(): Promise<void> {
    // Only the latest answer counts: an earlier one may arrive after it.
    const version = ++this.countsVersion;
    const current = () => !this.destroyRef.destroyed && version === this.countsVersion;
    try {
      const counts = await firstValueFrom(
        this.api.countInvoiceSearch({ query: this.applied(), view: this.view(), ...this.chosen() }),
      );
      if (current()) {
        this.counts.set(counts);
      }
    } catch {
      // The views are then shown without counts; the list shows its own failure if the API is down.
      if (current()) {
        this.counts.set(null);
      }
    }
  }

  // The filters as the API takes them: none where nothing is chosen.
  private chosen() {
    const filters = this.filters();
    return {
      taxCase: filters.taxCase || null,
      payment: filters.payment || null,
      currency: filters.currency || null,
    };
  }

  private list(before?: Cursor) {
    const query = this.applied();
    if (query === null && this.chips().length === 0) {
      return this.api.listInvoices(this.view(), before?.arrivedAt, before?.documentId, PAGE_SIZE);
    }
    // A search or a filter travels in the body (ADR 0036).
    return this.api.searchInvoices({
      view: this.view(),
      query,
      beforeArrivedAt: before?.arrivedAt ?? null,
      beforeDocumentId: before?.documentId ?? null,
      size: PAGE_SIZE,
      ...this.chosen(),
    });
  }

  private focus(id: string): void {
    afterNextRender(() => globalThis.document.getElementById(id)?.focus(), {
      injector: this.injector,
    });
  }

  private outdated(version: number): boolean {
    return this.destroyRef.destroyed || version !== this.version;
  }
}

function cursor(
  arrivedAt: string | null | undefined,
  documentId: string | null | undefined,
): Cursor | null {
  return arrivedAt && documentId ? { arrivedAt, documentId } : null;
}
