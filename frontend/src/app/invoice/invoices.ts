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
  UiAlert,
  UiButton,
  UiFilterBar,
  UiHeading,
  UiIcon,
  UiSearchField,
  UiSegment,
  UiSegmented,
  UiStatus,
} from '../ui';
import { FOCUS_OUTLINE, FOCUS_OUTLINE_INSET } from '../ui/focus';
import { Organizations } from '../organization/organizations';
import { calendarDay, kindLabel } from './invoice-format';
import { InvoiceWindow, openInvoiceWindow } from './invoice-window';

type View = 'ALL' | 'ACTION_NEEDED';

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
    </ui-filter-bar>

    <section
      id="invoices"
      tabindex="-1"
      [attr.aria-label]="listLabel()"
      class="overflow-hidden rounded-lg border border-subtle bg-surface"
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
              <p class="max-w-xl text-sm text-muted" i18n>
                No invoice in this view matches the search.
              </p>
              <button
                uiButton="secondary"
                size="small"
                type="button"
                class="mt-2 self-start"
                (click)="resetSearch()"
                i18n
              >
                Reset search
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
          <ul>
            @for (invoice of invoices; track invoice.id) {
              <li
                [id]="'invoice-' + invoice.id"
                tabindex="-1"
                class="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-subtle px-4 py-3.5 first:border-t-0 even:bg-ground hover:bg-subtle sm:px-5"
                [class]="focusOutline"
              >
                <button
                  type="button"
                  aria-haspopup="dialog"
                  class="flex min-w-0 flex-1 basis-64 cursor-pointer items-center gap-3 rounded-md text-left"
                  [class]="buttonOutline"
                  (click)="open(invoice)"
                >
                  <span
                    class="flex size-10 shrink-0 items-center justify-center rounded-md bg-info-surface text-accent"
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
                <span class="shrink-0 basis-28 text-sm text-muted">
                  @if (invoice.invoiceDate) {
                    {{ day(invoice.invoiceDate) }}
                  } @else {
                    <ng-container i18n>No date</ng-container>
                  }
                </span>
                <span class="shrink-0 basis-36">
                  @if (invoice.checked) {
                    <ui-status tone="success" i18n>Checked</ui-status>
                  } @else if (invoice.status === 'ACTION_NEEDED') {
                    <ui-status tone="attention" i18n>Action needed</ui-status>
                  } @else {
                    <ui-status tone="info" i18n>To check</ui-status>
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
  protected readonly buttonOutline = FOCUS_OUTLINE;
  protected readonly MAX_QUERY_LENGTH = MAX_QUERY_LENGTH;
  // Only those who may upload are asked to.
  protected readonly canUpload = computed(() => this.organizations.can('EDIT_DOCUMENTS'));

  protected readonly view = signal<View>('ALL');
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
  protected readonly searching = computed(() => this.applied() !== null);
  private readonly searchField = viewChild.required(UiSearchField);
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  // Counts the lists asked for: an answer for an earlier one is not shown under a later one.
  private version = 0;
  private countsVersion = 0;

  private window: DialogRef<void, InvoiceWindow> | null = null;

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
    ref.closed.subscribe(() => {
      this.window = null;
      // A value changed in it may change its status, number or sender here (#352).
      if (window?.changed() && !this.destroyRef.destroyed) {
        void this.loadCounts();
        void this.reload();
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
      void this.reload();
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
      const query = this.applied();
      const counts = await firstValueFrom(
        query === null ? this.api.countInvoices() : this.api.countInvoiceSearch({ query }),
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

  private list(before?: Cursor) {
    const query = this.applied();
    if (query === null) {
      return this.api.listInvoices(this.view(), before?.arrivedAt, before?.documentId, PAGE_SIZE);
    }
    return this.api.searchInvoices({
      view: this.view(),
      query,
      beforeArrivedAt: before?.arrivedAt ?? null,
      beforeDocumentId: before?.documentId ?? null,
      size: PAGE_SIZE,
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
