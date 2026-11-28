import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { DATE_PIPE_DEFAULT_OPTIONS, DatePipe, DOCUMENT } from '@angular/common';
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
import {
  AnalysisResult,
  AnalysisService,
  DocumentCounts,
  DocumentFilter,
  DocumentsService,
  DocumentSummary,
  DocumentUploader,
} from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import {
  Choice,
  UiAlert,
  UiButton,
  UiChoiceGroup,
  UiDialogs,
  UiFilterBar,
  UiFilterChip,
  UiFilterMenu,
  UiHeading,
  UiIcon,
  UiMarker,
  UiSearchField,
  UiSegment,
  UiSegmented,
  UiLink,
  UiStatus,
} from '../ui';
import { FOCUS_OUTLINE, FOCUS_OUTLINE_INSET } from '../ui/focus';
import { Organizations } from '../organization/organizations';
import { InvoiceWindow, openInvoiceWindow } from '../invoice/invoice-window';
import {
  AnalysisLine,
  analysisLine,
  AnalysisMark,
  repeatsInvoice,
  stoppedByAnalysis,
} from './analysis-line';
import { confirmDeletion, fileSize, lastDayKept, personName } from './document-format';
import { DocumentWindow, DocumentWindowResult, openDocumentWindow } from './document-window';

type View = 'INBOX' | 'ATTENTION' | 'TRASH';

const VIEWS: readonly View[] = ['INBOX', 'ATTENTION', 'TRASH'];
// How often the list asks how an analysis goes: it takes some seconds to a minute.
const FOLLOW_MS = 5000;
const FOLLOW_MAX_MS = 60_000;
const ANALYSES_AT_ONCE = 100;

const GLYPHS: Record<AnalysisMark, string> = {
  analysing: '◌',
  invoice: '→',
  attention: '◆',
  failed: '✕',
};

const MARK_CLASSES: Record<AnalysisMark, string> = {
  analysing: 'text-muted',
  invoice: 'text-accent',
  attention: 'text-attention-mark',
  failed: 'text-danger-mark',
};

const PAGE_SIZE = 50;
const SEARCH_DELAY_MS = 300;
const ANYONE = 'anyone';
// The longest term the server takes.
const MAX_QUERY_LENGTH = 200;
type Period = 'any' | 'today' | 'week' | 'month';

/** Where the next page begins. */
interface Cursor {
  uploadedAt: string;
  id: string;
}

/**
 * The documents uploaded for the organization (#266, ADR 0031): the working views and the trash,
 * from which they are restored or, by owners and admins, deleted for good. The original of each is
 * archived as it was uploaded (ADR 0030).
 */
@Component({
  selector: 'app-inbox',
  imports: [
    DatePipe,
    RouterLink,
    UiAlert,
    UiButton,
    UiChoiceGroup,
    UiFilterBar,
    UiFilterChip,
    UiFilterMenu,
    UiHeading,
    UiIcon,
    UiMarker,
    UiSearchField,
    UiSegment,
    UiSegmented,
    UiStatus,
    UiLink,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5' },
  template: `
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="flex max-w-2xl min-w-0 flex-1 basis-80 flex-col gap-2">
        <h1 uiHeading i18n>Inbox</h1>
        <p class="text-muted" i18n>
          All documents uploaded for {{ organizations.current()?.name }}. The original is archived
          as it was uploaded.
        </p>
        <!-- There from the start, so what appears in it is read out. -->
        <div aria-live="polite" class="mt-2">
          @if (notice(); as message) {
            <ui-alert tone="success">
              <span class="wrap-anywhere">{{ message }}</span>
              @if (undoable()) {
                <button
                  data-alert-action
                  id="undo"
                  uiButton="on-success"
                  size="small"
                  type="button"
                  [attr.aria-disabled]="busy() || null"
                  (click)="undo()"
                >
                  <ui-icon name="undo" [size]="14" />
                  <ng-container i18n>Undo</ng-container>
                </button>
              }
              <button
                data-alert-action
                uiButton="on-success-icon"
                size="small"
                type="button"
                aria-label="Close"
                i18n-aria-label
                (click)="closeNotice()"
              >
                <ui-icon name="close" [size]="16" />
              </button>
            </ui-alert>
          } @else if (actionFailure(); as message) {
            <ui-alert>{{ message }}</ui-alert>
          }
        </div>
      </div>

      @if (canEdit()) {
        <a uiButton routerLink="/inbox/upload" class="shrink-0">
          <ui-icon name="upload" [size]="16" />
          <ng-container i18n>Upload documents</ng-container>
        </a>
      }
    </div>

    <!-- Views, search and filters in one bar (#317, design canvas "Eingang · Suche V2"). -->
    <ui-filter-bar label="Search documents" i18n-label>
      <ui-segmented label="View" i18n-label [hideLabel]="true">
        @for (each of views; track each) {
          <button [uiSegment]="view() === each" (click)="pick(each)">
            {{ viewLabel(each) }}
            @if (counts(); as counts) {
              <!-- In the segment's own color: white on the chosen one. With a search, how many
                   match in each view, so it shows where else it found something. -->
              <span class="font-mono text-xs">{{ countOf(counts, each) }}</span>
            }
          </button>
        }
      </ui-segmented>
      <ui-search-field
        label="Search file names"
        i18n-label
        placeholder="Search…"
        i18n-placeholder
        [maxLength]="MAX_QUERY_LENGTH"
        [value]="query()"
        (valueChange)="type($event)"
      />
      <ui-filter-menu>
        <ui-choice-group
          label="Uploaded by"
          i18n-label
          [choices]="uploaderChoices()"
          [value]="uploadedBy()"
          (valueChange)="pickUploader($event)"
        />
        <ui-choice-group
          label="Period"
          i18n-label
          [choices]="periodChoices"
          [value]="period()"
          (valueChange)="pickPeriod($event)"
        />
      </ui-filter-menu>
      @if (uploadedBy() !== ANYONE) {
        <ui-filter-chip chips [label]="uploaderLabel()" (remove)="pickUploader(ANYONE)" />
      }
      @if (period() !== 'any') {
        <ui-filter-chip chips [label]="periodLabel()" (remove)="pickPeriod('any')" />
      }
    </ui-filter-bar>
    @if (searching()) {
      <div class="-mt-2 flex flex-wrap items-center gap-x-3 text-sm text-muted">
        @if (resultLine()) {
          <span>{{ resultLine() }}</span>
        }
        <button uiButton="text" size="small" type="button" (click)="resetSearch()" i18n>
          Reset search
        </button>
      </div>
    }

    <section
      id="documents"
      tabindex="-1"
      [attr.aria-label]="listLabel()"
      class="@container overflow-hidden rounded-lg border border-subtle bg-surface"
      [class]="focusOutline"
    >
      <!-- What a view or a further page brought, for those who cannot see the list change. -->
      <p role="status" class="sr-only">{{ status() }}</p>
      @if (failed()) {
        <div class="flex flex-col items-start gap-3 p-6 sm:p-8">
          <ui-alert class="self-stretch">{{ failureMessage() }}</ui-alert>
          <button
            uiButton="secondary"
            size="small"
            type="button"
            [attr.aria-disabled]="loading() || null"
            (click)="retry()"
            i18n
          >
            Try again
          </button>
        </div>
      } @else if (documents(); as documents) {
        @if (documents.length === 0) {
          <div
            id="documents-empty"
            tabindex="-1"
            class="flex flex-col gap-2 p-6 outline-none sm:p-10"
          >
            <p class="font-extrabold">{{ emptyTitle() }}</p>
            <p class="max-w-xl text-sm text-muted wrap-anywhere">{{ emptyText() }}</p>
            @if (searching()) {
              <button
                uiButton="secondary"
                size="small"
                type="button"
                class="mt-2 self-start"
                (click)="resetSearch()"
                i18n
              >
                Reset search and filters
              </button>
            } @else if (canEdit() && view() === 'INBOX') {
              <a uiButton routerLink="/inbox/upload" class="mt-2 self-start" i18n>
                Upload the first documents
              </a>
            }
          </div>
        } @else {
          <!-- What each column holds; the rows say it again to a screen reader in their own words. -->
          <div
            aria-hidden="true"
            class="hidden gap-4 border-b border-subtle bg-ground px-5 py-2.5 font-mono text-xs tracking-wider text-muted uppercase @3xl:grid"
            [class]="columns()"
          >
            <span class="pl-13" i18n>Document · Result</span>
            @if (view() === 'TRASH') {
              <span i18n>In the trash</span>
              <span></span>
            } @else {
              <span i18n>Uploaded by</span>
              <span i18n>Arrived</span>
              <span i18n>Status</span>
            }
          </div>
          <ul>
            @for (document of documents; track document.id) {
              <li
                [id]="'document-' + document.id"
                tabindex="-1"
                class="flex flex-col gap-2.5 border-t border-subtle px-4 py-3.5 first:border-t-0 hover:bg-subtle sm:px-5 @3xl:grid @3xl:items-center @3xl:gap-4"
                [class]="focusOutline + ' ' + columns()"
              >
                <!-- The line on the analysis sits under the name, outside the button: it holds a link and a
                     button of its own. -->
                <div class="flex min-w-0 flex-col gap-0.5">
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    class="flex min-w-0 cursor-pointer items-center gap-3 rounded-md text-left"
                    [class]="buttonOutline"
                    (click)="open(document)"
                  >
                    <span
                      class="flex size-10 shrink-0 items-center justify-center rounded-md bg-subtle text-muted"
                    >
                      <ui-icon name="document" [size]="20" />
                    </span>
                    <span class="flex min-w-0 flex-col gap-0.5">
                      <!-- What the search found in the name is marked; each part its own element, so no space
                         comes between them. -->
                      <span [id]="'name-' + document.id" class="font-bold wrap-anywhere">
                        @for (part of names().get(document.id); track $index) {
                          @if (part.hit) {
                            <!-- Without the marker's padding, which would read as a space in the name; underlined,
                               so the match shows without its color too. -->
                            <mark
                              uiMarker
                              class="px-0! underline decoration-2 underline-offset-2"
                              >{{ part.text }}</mark
                            >
                          } @else {
                            <span>{{ part.text }}</span>
                          }
                        }
                      </span>
                      @if (!lines().has(document.id)) {
                        <span class="text-sm text-muted">
                          {{ view() === 'TRASH' ? sizeAndUploader(document) : size(document.size) }}
                        </span>
                      }
                    </span>
                  </button>
                  @if (lines().get(document.id); as line) {
                    <!-- The mark stays beside the first line of a text that wraps. -->
                    <p class="flex items-start gap-1.5 pl-13 text-sm text-muted">
                      <span
                        aria-hidden="true"
                        class="shrink-0 font-extrabold"
                        [class]="markClasses[line.mark]"
                        >{{ glyphs[line.mark] }}</span
                      >
                      <span class="min-w-0 wrap-anywhere">
                        @if (line.opens) {
                          <button
                            uiLink
                            type="button"
                            aria-haspopup="dialog"
                            class="text-left"
                            (click)="openInvoice(document.id)"
                          >
                            {{ line.text }}<span class="sr-only" i18n>: open the invoice</span>
                          </button>
                        } @else {
                          <!-- What asks for action reads in its colour, as its mark does. -->
                          <span
                            [class.text-ink]="
                              line.mark !== 'analysing' && line.mark !== 'attention'
                            "
                            [class.text-attention-ink]="line.mark === 'attention'"
                            >{{ line.text }}</span
                          >
                        }
                        @if (canEdit() && analyses().get(document.id)?.state === 'FAILED') {
                          {{ ' ' }}
                          <button
                            uiLink
                            type="button"
                            [attr.aria-disabled]="retrying().has(document.id) || null"
                            [attr.aria-describedby]="'name-' + document.id"
                            (click)="retryAnalysis(document)"
                            i18n
                          >
                            Try again
                          </button>
                        }
                      </span>
                    </p>
                  }
                </div>
                @if (view() === 'TRASH') {
                  <span class="flex min-w-0 flex-col gap-0.5 text-sm text-muted">
                    <span i18n>Discarded on {{ document.discardedAt | date: 'mediumDate' }}</span>
                    <span class="wrap-anywhere">{{ discardedBy(document) }}</span>
                    <span class="font-semibold text-ink" i18n
                      >Will be deleted after {{ deletedAfter(document) }}</span
                    >
                  </span>
                  @if (canEdit() || canDelete()) {
                    <span class="flex flex-none flex-wrap gap-2 sm:justify-end">
                      @if (canEdit()) {
                        <button
                          uiButton="secondary"
                          size="small"
                          type="button"
                          [attr.aria-disabled]="busy() || null"
                          [attr.aria-describedby]="'name-' + document.id"
                          (click)="restore(document)"
                          i18n
                        >
                          Restore
                        </button>
                      }
                      @if (canDelete()) {
                        <button
                          uiButton="danger-secondary"
                          size="small"
                          type="button"
                          aria-haspopup="dialog"
                          [attr.aria-disabled]="busy() || null"
                          [attr.aria-describedby]="'name-' + document.id"
                          (click)="deleteForGood(document)"
                          i18n
                        >
                          Delete for good
                        </button>
                      }
                    </span>
                  }
                } @else {
                  <span class="min-w-0 text-sm wrap-anywhere">{{ uploader(document) }}</span>
                  <span class="text-sm text-muted">{{ uploadedAt(document) }}</span>
                  <span>
                    <!-- A copy in doubt first: deciding on it may settle the rest. -->
                    @if (duplicate(document)) {
                      <ui-status tone="attention" i18n>Duplicate</ui-status>
                    } @else if (needsAction(document)) {
                      <ui-status tone="attention" i18n>Action needed</ui-status>
                    } @else {
                      <ui-status tone="success" i18n>Received</ui-status>
                    }
                  </span>
                }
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
              Load more documents
            </button>
          </div>
        }
      } @else {
        <ul aria-hidden="true">
          @for (width of skeletons; track $index) {
            <li
              class="flex items-center gap-3 border-t border-subtle px-4 py-3.5 first:border-t-0 sm:px-5"
            >
              <span class="h-10 w-8 shrink-0 rounded-xs bg-subtle"></span>
              <span class="flex flex-1 flex-col gap-2">
                <span class="h-3 rounded-full bg-subtle" [style.width]="width"></span>
                <span class="h-3 w-16 rounded-full bg-subtle"></span>
              </span>
            </li>
          }
        </ul>
        <p class="border-t border-subtle px-4 py-3 text-sm text-muted sm:px-5" i18n>
          Loading documents…
        </p>
      }
    </section>

    @if (view() === 'TRASH' && !canDelete() && (documents()?.length ?? 0) > 0) {
      <p class="text-sm text-muted">
        @if (canEdit()) {
          <ng-container i18n
            >Only owners and administrators can delete for good. What you do not restore is deleted
            on the day shown.</ng-container
          >
        } @else {
          <ng-container i18n
            >Accountants, administrators and owners can restore; only owners and administrators can
            delete for good.</ng-container
          >
        }
      </p>
    }
  `,
})
export class Inbox {
  protected readonly organizations = inject(Organizations);
  private readonly api = inject(DocumentsService);
  private readonly analysisApi = inject(AnalysisService);
  private readonly dialogs = inject(UiDialogs);
  private readonly dialog = inject(Dialog);
  private readonly locale = inject(LOCALE_ID);
  // As the date pipe shows the other dates.
  private readonly timezone = inject(DATE_PIPE_DEFAULT_OPTIONS, { optional: true })?.timezone;
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  // Built once: the list asks for a time on every row and every check.
  private readonly yearFormat = new Intl.DateTimeFormat('en', {
    timeZone: this.timezone,
    year: 'numeric',
  });
  private readonly thisYear = this.yearFormat.format(new Date());
  private readonly dayAndTime = dateTimeFormat(this.locale, this.timezone, false);
  private readonly dayYearAndTime = dateTimeFormat(this.locale, this.timezone, true);

  protected readonly views = VIEWS;
  protected readonly skeletons = ['60%', '45%', '70%', '50%'];
  protected readonly focusOutline = FOCUS_OUTLINE_INSET;
  protected readonly buttonOutline = FOCUS_OUTLINE;

  protected readonly canEdit = computed(() => this.organizations.can('EDIT_DOCUMENTS'));
  protected readonly glyphs = GLYPHS;
  protected readonly markClasses = MARK_CLASSES;
  /** What the analysis made of each document shown, by its id; none for one it has not begun. */
  protected readonly analyses = signal<ReadonlyMap<string, AnalysisResult>>(new Map());
  protected readonly lines = computed(
    () =>
      new Map<string, AnalysisLine>(
        [...this.analyses()].map(([id, result]) => [id, analysisLine(result)]),
      ),
  );
  protected readonly retrying = signal<ReadonlySet<string>>(new Set());
  private analysisTimer: ReturnType<typeof setTimeout> | undefined;
  private followDelay = FOLLOW_MS;
  protected readonly canDelete = computed(() => this.organizations.can('DELETE_DOCUMENTS'));

  protected readonly view = signal<View>('INBOX');
  protected readonly documents = signal<DocumentSummary[] | null>(null);
  protected readonly next = signal<Cursor | null>(null);
  protected readonly counts = signal<DocumentCounts | null>(null);
  protected readonly loading = signal(false);
  protected readonly loadingMore = signal(false);
  protected readonly failed = signal(false);
  protected readonly failureMessage = signal('');
  protected readonly moreFailure = signal<string | null>(null);
  protected readonly listStatus = signal('');
  protected readonly notice = signal<string | null>(null);
  /** A document just put in the trash from its window, which the notice offers to bring back. */
  protected readonly undoable = signal<DocumentSummary | null>(null);
  protected readonly actionFailure = signal<string | null>(null);
  /** A restore or deletion is under way; one at a time. */
  protected readonly busy = signal(false);

  // Search and filters (#317). The term goes in a POST body, never in a URL (ADR 0036).
  protected readonly ANYONE = ANYONE;
  protected readonly MAX_QUERY_LENGTH = MAX_QUERY_LENGTH;
  // What the member has typed and chosen…
  protected readonly query = signal('');
  protected readonly uploadedBy = signal(ANYONE);
  protected readonly period = signal<Period>('any');
  /**
   * …and the search the list shows, taken from it when it is sent: the term typed meanwhile does not
   * mark or page a list it did not find, and the period's start stays put for all its pages.
   */
  private readonly applied = signal<DocumentFilter | null>(null);
  private readonly uploaders = signal<DocumentUploader[]>([]);
  private readonly searchField = viewChild.required(UiSearchField);
  protected readonly searching = computed(() => this.applied() !== null);
  /** Each name in parts, those the search found marked; split again only when list or term change. */
  protected readonly names = computed(() => {
    const query = this.applied()?.query ?? null;
    return new Map(
      (this.documents() ?? []).map((document) => [
        document.id,
        nameParts(document.fileName, query),
      ]),
    );
  });
  protected readonly uploaderChoices = computed<Choice[]>(() => [
    { value: ANYONE, label: $localize`Everyone` },
    ...this.uploaders().map((uploader) => ({
      value: uploader.userId,
      label: personName(uploader) ?? '',
    })),
  ]);
  protected readonly periodChoices: Choice[] = [
    { value: 'any', label: $localize`Any time` },
    { value: 'today', label: $localize`Today` },
    { value: 'week', label: $localize`Last 7 days` },
    { value: 'month', label: $localize`This month` },
  ];
  protected readonly uploaderLabel = computed(
    () => this.uploaderChoices().find((choice) => choice.value === this.uploadedBy())?.label ?? '',
  );
  protected readonly periodLabel = computed(
    () => this.periodChoices.find((choice) => choice.value === this.period())?.label ?? '',
  );
  /**
   * How many the search found in the view: the view's count, not only the page shown. Nothing
   * while it is unknown, rather than a "0" that reads as no match.
   */
  protected readonly resultLine = computed(() => {
    const counts = this.counts();
    if (!counts || this.failed()) {
      return '';
    }
    const found = this.countOf(counts, this.view());
    const view = this.viewLabel(this.view());
    return found === 1
      ? $localize`1 document in “${view}:view:”`
      : $localize`${found}:count: documents in “${view}:view:”`;
  });
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  // Once a search's page is there, its result line is what is read out; until the next change.
  private readonly announceResult = signal(false);
  protected readonly status = computed(() =>
    this.announceResult() && this.resultLine() ? this.resultLine() : this.listStatus(),
  );

  protected readonly emptyTitle = computed(() => {
    if (this.searching()) {
      return $localize`No documents found`;
    }
    switch (this.view()) {
      case 'INBOX':
        return $localize`No documents yet`;
      case 'ATTENTION':
        return $localize`No action needed`;
      case 'TRASH':
        return $localize`The trash is empty`;
    }
  });

  protected readonly emptyText = computed(() => {
    const applied = this.applied();
    if (applied) {
      const query = applied.query;
      const view = this.viewLabel(this.view());
      return query
        ? $localize`No file name in “${view}:view:” contains “${query}:query:”. The other views show their matches in their counts.`
        : $localize`No documents match these filters.`;
    }
    switch (this.view()) {
      case 'INBOX':
        return this.canEdit()
          ? $localize`Upload the first invoices. Each file becomes a document in the inbox; the original is archived.`
          : $localize`As soon as someone uploads documents, they appear here.`;
      case 'ATTENTION':
        return $localize`Documents that may be duplicates, and documents the analysis did not take as an invoice, appear here.`;
      case 'TRASH':
        return $localize`Discarded documents stay here until the end of the following year and can be restored.`;
    }
  });

  // Counts the views chosen: an answer for an earlier one is not shown under a later one.
  private version = 0;
  private window: DialogRef<DocumentWindowResult, DocumentWindow> | null = null;
  // Closed with the page, as the document window is: it shows this organization's invoice.
  private invoiceWindow: DialogRef<void, InvoiceWindow> | null = null;
  private countsVersion = 0;

  constructor() {
    void this.reload();
    void this.loadCounts();
    void this.loadUploaders();
    this.destroyRef.onDestroy(() => clearTimeout(this.searchTimer));
    this.destroyRef.onDestroy(() => clearTimeout(this.analysisTimer));
    // The window lives outside the page, and the CDK closes it on the browser's back button only:
    // when the session ends or the organization changes, it goes with the page, so no document of
    // the one before stays on screen.
    this.destroyRef.onDestroy(() => this.window?.close());
    this.destroyRef.onDestroy(() => this.invoiceWindow?.close());
  }

  protected viewLabel(view: View): string {
    switch (view) {
      case 'INBOX':
        // Its own text: the audit log's "All" reads "Alles" in German, a view of documents "Alle".
        return $localize`:document view|All documents of the inbox:All`;
      case 'ATTENTION':
        return $localize`Action needed`;
      case 'TRASH':
        return $localize`Trash`;
    }
  }

  /** Names what the region holds, not only the view: "Alle" alone says nothing in a list of regions. */
  protected listLabel(): string {
    return $localize`Documents: ${this.viewLabel(this.view())}:view:`;
  }

  /** The notice goes with its button, so focus moves on to the list rather than falling back to the page. */
  protected closeNotice(): void {
    this.notice.set(null);
    this.undoable.set(null);
    this.focus('documents');
  }

  protected countOf(counts: DocumentCounts, view: View): number {
    switch (view) {
      case 'INBOX':
        return counts.inbox;
      case 'ATTENTION':
        return counts.attention;
      case 'TRASH':
        return counts.trash;
    }
  }

  protected pick(view: View): void {
    if (view === this.view()) {
      return;
    }
    this.view.set(view);
    this.notice.set(null);
    this.undoable.set(null);
    this.actionFailure.set(null);
    void this.reload();
  }

  /** Typing waits a moment before it searches, so not every key sends a request. */
  protected type(value: string): void {
    this.query.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      // Moved on into the list meanwhile: it goes with the old result, so focus waits on the list.
      const inList = this.document
        .getElementById('documents')
        ?.contains(this.document.activeElement);
      this.search();
      if (inList) {
        this.focus('documents');
      }
    }, SEARCH_DELAY_MS);
  }

  protected pickUploader(value: string): void {
    this.uploadedBy.set(value);
    this.search();
  }

  protected pickPeriod(value: string): void {
    this.period.set(value as Period);
    this.search();
  }

  /** Back to the whole view; the button goes with the search, so focus moves to the search field. */
  protected resetSearch(): void {
    this.query.set('');
    this.uploadedBy.set(ANYONE);
    this.period.set('any');
    this.search();
    afterNextRender(() => this.searchField().focus(), { injector: this.injector });
  }

  protected size(bytes: number): string {
    return fileSize(bytes, this.locale);
  }

  protected uploader(document: DocumentSummary): string {
    return personName(document.uploadedBy) ?? $localize`Former member`;
  }

  protected sizeAndUploader(document: DocumentSummary): string {
    const size = this.size(document.size);
    const uploader = personName(document.uploadedBy);
    return uploader
      ? $localize`${size}:size: · uploaded by ${uploader}:name:`
      : $localize`${size}:size: · uploaded by a former member`;
  }

  protected discardedBy(document: DocumentSummary): string {
    const discarder = personName(document.discardedBy);
    return discarder ? $localize`by ${discarder}:name:` : $localize`by a former member`;
  }

  /** Day and time, in the time zone of the other dates; the year only when it is not this one. */
  protected uploadedAt(document: DocumentSummary): string {
    const at = new Date(document.uploadedAt);
    const format =
      this.yearFormat.format(at) === this.thisYear ? this.dayAndTime : this.dayYearAndTime;
    return format.format(at);
  }

  protected deletedAfter(document: DocumentSummary): string {
    return lastDayKept(document.discardedAt ?? document.uploadedAt, this.locale);
  }

  /** Opens the document in a window; a decision taken there shows in the list and its counts. */
  protected async open(document: DocumentSummary): Promise<void> {
    const version = this.version;
    const ref = (this.window = openDocumentWindow(
      this.dialog,
      document,
      this.analyses().get(document.id),
    ));
    // Taken now: the CDK lets go of the component once the window closes.
    const window = ref.componentInstance;
    const done = await firstValueFrom(ref.closed);
    this.window = null;
    // Also when it changed only the original, which may be in this view.
    if ((!done && !window?.changed()) || this.destroyRef.destroyed) {
      return;
    }
    this.notice.set(done?.notice ?? null);
    this.undoable.set(done?.discarded ?? null);
    void this.loadCounts();
    // At once: the row it was opened from, where focus came back, goes with the reload.
    this.focus('documents');
    if (version === this.version) {
      await this.reload();
      this.focus('documents');
    }
  }

  /** Takes back a discarding: the trash kept the document, so it returns as it was. */
  protected async undo(): Promise<void> {
    const document = this.undoable();
    if (!document || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.actionFailure.set(null);
    try {
      await firstValueFrom(this.api.restoreDocument(document.id));
      if (this.destroyRef.destroyed) {
        return;
      }
      this.undoable.set(null);
      this.notice.set($localize`“${document.fileName}:fileName:” is back in the inbox.`);
      this.focus('documents');
      void this.loadCounts();
      await this.reload();
    } catch (error) {
      if (!this.destroyRef.destroyed) {
        this.undoable.set(null);
        this.notice.set(null);
        const failure = apiFailure(error);
        if (
          failure.kind === 'rejected' &&
          (failure.status === HttpStatusCode.Conflict || failure.status === HttpStatusCode.NotFound)
        ) {
          // Restored or deleted by someone else meanwhile: the list shows how it is now.
          this.actionFailure.set(
            $localize`“${document.fileName}:fileName:” is no longer in the trash.`,
          );
          void this.loadCounts();
          void this.reload();
        } else {
          this.actionFailure.set(apiFailureMessage(failure));
        }
        // The notice goes with the Undo pressed: focus moves on to the list.
        this.focus('documents');
      }
    } finally {
      if (!this.destroyRef.destroyed) {
        this.busy.set(false);
      }
    }
  }

  protected async restore(document: DocumentSummary): Promise<void> {
    if (this.busy()) {
      return;
    }
    await this.act(
      document,
      () => firstValueFrom(this.api.restoreDocument(document.id)),
      () => $localize`“${document.fileName}:fileName:” is back in the inbox.`,
    );
  }

  protected async deleteForGood(document: DocumentSummary): Promise<void> {
    if (this.busy()) {
      return;
    }
    const confirmed = await confirmDeletion(this.dialogs, document, this.locale, this.timezone);
    if (!confirmed || this.destroyRef.destroyed) {
      return;
    }
    await this.act(
      document,
      () => firstValueFrom(this.api.deleteDocument(document.id)),
      () =>
        $localize`“${document.fileName}:fileName:” was deleted for good. The audit log notes that the file existed.`,
    );
  }

  /**
   * Restores or deletes a document of the trash. It leaves the list either way, and focus moves to
   * the row that takes its place, so it never falls back to the page.
   */
  private async act(
    document: DocumentSummary,
    call: () => Promise<unknown>,
    done: () => string,
  ): Promise<void> {
    const version = this.version;
    this.busy.set(true);
    this.notice.set(null);
    this.undoable.set(null);
    this.actionFailure.set(null);
    try {
      await call();
      if (this.outdated(version)) {
        return;
      }
      this.remove(document);
      this.notice.set(done());
    } catch (error) {
      if (this.outdated(version)) {
        return;
      }
      const failure = apiFailure(error);
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.NotFound) {
        // Deleted by someone else meanwhile: gone either way.
        this.remove(document);
        this.actionFailure.set(
          $localize`“${document.fileName}:fileName:” is no longer in the trash.`,
        );
      } else if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Conflict) {
        // Restored by someone else meanwhile.
        this.remove(document);
        this.actionFailure.set(
          $localize`“${document.fileName}:fileName:” was changed by someone else meanwhile and is no longer in the trash.`,
        );
      } else if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden) {
        // Rights come with the list of organizations: loaded again, the page hides what the member
        // may no longer do.
        await this.organizations.selectAny().catch(() => undefined);
        if (!this.outdated(version)) {
          this.actionFailure.set($localize`You may no longer do this in this organization.`);
        }
      } else {
        this.actionFailure.set(apiFailureMessage(failure));
      }
    } finally {
      if (!this.outdated(version)) {
        this.busy.set(false);
      }
      // Also when the member has moved on to another view: the change happened all the same.
      if (!this.destroyRef.destroyed) {
        void this.loadCounts();
      }
    }
  }

  private remove(document: DocumentSummary): void {
    const shown = this.documents() ?? [];
    const index = shown.findIndex((each) => each.id === document.id);
    const rest = shown.filter((each) => each.id !== document.id);
    this.documents.set(rest);
    if (rest.length === 0 && this.next() !== null) {
      // The page is emptied but more follow: they are shown instead of a view that says it is empty.
      void this.reload();
      this.focus('documents');
      return;
    }
    const target = rest[index] ?? rest[index - 1];
    this.focus(target ? `document-${target.id}` : 'documents-empty');
  }

  protected async loadMore(): Promise<void> {
    const before = this.next();
    if (this.loadingMore() || before === null) {
      return;
    }
    const shown = this.documents()?.length ?? 0;
    const version = this.version;
    this.loadingMore.set(true);
    this.moreFailure.set(null);
    try {
      const page = await firstValueFrom(this.list(before));
      if (this.outdated(version)) {
        return;
      }
      this.documents.set([...(this.documents() ?? []), ...page.documents]);
      this.next.set(cursor(page.nextUploadedAt, page.nextId));
      void this.loadAnalyses(page.documents, version);
      this.announceResult.set(false);
      this.listStatus.set($localize`More documents loaded: ${page.documents.length}:count:.`);
      // The button goes with the last page: focus moves on to the first document it brought.
      if (this.next() === null) {
        const documents = this.documents() ?? [];
        const target = documents[shown] ?? documents.at(-1);
        this.focus(target ? `document-${target.id}` : 'documents-empty');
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

  protected async retry(): Promise<void> {
    if (this.loading()) {
      return;
    }
    void this.loadCounts();
    await this.reload();
    if (!this.failed() && !this.destroyRef.destroyed) {
      const first = this.documents()?.[0];
      this.focus(first ? `document-${first.id}` : 'documents-empty');
    }
  }

  /** The newest page of the view chosen, from the start. */
  private async reload(): Promise<void> {
    const version = ++this.version;
    this.loading.set(true);
    this.failed.set(false);
    this.documents.set(null);
    this.analyses.set(new Map());
    clearTimeout(this.analysisTimer);
    this.next.set(null);
    this.moreFailure.set(null);
    this.loadingMore.set(false);
    this.busy.set(false);
    this.announceResult.set(false);
    this.listStatus.set($localize`Loading documents…`);
    try {
      const page = await firstValueFrom(this.list());
      if (this.outdated(version)) {
        return;
      }
      this.documents.set(page.documents);
      this.next.set(cursor(page.nextUploadedAt, page.nextId));
      this.failed.set(false);
      void this.loadAnalyses(page.documents, version);
      this.listStatus.set(
        page.documents.length === 0
          ? this.emptyTitle()
          : page.documents.length === 1
            ? $localize`1 document`
            : $localize`${page.documents.length}:count: documents`,
      );
      // With a search, the total in the view, as the result line shows it, once its count is there.
      // Nothing found reads better as such than as "0 documents".
      this.announceResult.set(this.searching() && page.documents.length > 0);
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
          : $localize`The documents could not be loaded. Please try again in a few minutes.`,
      );
      this.failed.set(true);
      this.listStatus.set('');
    } finally {
      if (!this.outdated(version)) {
        this.loading.set(false);
      }
    }
  }

  private search(): void {
    clearTimeout(this.searchTimer);
    const query = this.query();
    const filter: DocumentFilter = {
      // As typed, spaces included; nothing when blank.
      query: query.trim() ? query : null,
      uploadedBy: this.uploadedBy() === ANYONE ? null : this.uploadedBy(),
      uploadedSince: since(this.period(), new Date()),
    };
    this.applied.set(filter.query || filter.uploadedBy || filter.uploadedSince ? filter : null);
    // The counts of the search before are not those of this one.
    this.counts.set(null);
    this.notice.set(null);
    this.undoable.set(null);
    this.actionFailure.set(null);
    void this.reload();
    void this.loadCounts();
  }

  /** Who uploaded documents, to filter by. Without them, the filter offers everyone only. */
  private async loadUploaders(): Promise<void> {
    try {
      const uploaders = await firstValueFrom(this.api.listUploaders());
      if (!this.destroyRef.destroyed) {
        this.uploaders.set(uploaders);
      }
    } catch {
      // The list and its search work without them; only the choice of a person is missing.
    }
  }

  private async loadCounts(): Promise<void> {
    // Only the latest answer counts: an earlier one may arrive after it.
    const version = ++this.countsVersion;
    const current = () => !this.destroyRef.destroyed && version === this.countsVersion;
    try {
      const applied = this.applied();
      const counts = await firstValueFrom(
        applied ? this.api.countSearch(applied) : this.api.countDocuments(),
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
    const applied = this.applied();
    if (!applied) {
      return this.api.listDocuments(this.view(), before?.uploadedAt, before?.id, PAGE_SIZE);
    }
    return this.api.searchDocuments({
      view: this.view(),
      filter: applied,
      beforeUploadedAt: before?.uploadedAt ?? null,
      beforeId: before?.id ?? null,
      size: PAGE_SIZE,
    });
  }

  protected readonly repeatsInvoice = repeatsInvoice;

  // The columns where the list is wide enough for them, the same for its head and each row, so they
  // line up; narrower, as on a tablet or zoomed in, a row stacks instead of being squeezed.
  protected readonly columns = computed(() =>
    this.view() === 'TRASH'
      ? '@3xl:grid-cols-[minmax(0,1fr)_--spacing(64)_auto]'
      : '@3xl:grid-cols-[minmax(0,1fr)_--spacing(48)_--spacing(30)_--spacing(36)]',
  );

  protected duplicate(document: DocumentSummary): boolean {
    return (
      document.state === 'NEEDS_ATTENTION' ||
      this.repeatsInvoice(document, this.analyses().get(document.id))
    );
  }

  /** A document the analysis stopped needs a person, also when the list was read before it did. */
  protected needsAction(document: DocumentSummary): boolean {
    return stoppedByAnalysis(document, this.analyses().get(document.id));
  }

  /** The invoice the analysis made of a document, in its window. */
  protected openInvoice(documentId: string): void {
    const result = this.analyses().get(documentId);
    if (result?.invoiceId) {
      const ref = (this.invoiceWindow = openInvoiceWindow(this.dialog, {
        id: result.invoiceId,
        documentId,
        number: result.number ?? null,
        sender: result.sender ?? null,
      }));
      // Taken now: the CDK lets go of the component once the window closes.
      const window = ref.componentInstance;
      ref.closed.subscribe(() => {
        // A check changes whether its document may go to the trash (ADR 0046), a correction what
        // the line under it says: read again, or a decision acts on what is no longer so.
        if (window?.changed() && !this.destroyRef.destroyed) {
          void this.reload();
        }
      });
    }
  }

  /** Starts a failed analysis again; the line says it is under way and follows it. */
  protected async retryAnalysis(document: DocumentSummary): Promise<void> {
    if (this.retrying().has(document.id)) {
      return;
    }
    const version = this.version;
    this.retrying.update((ids) => new Set(ids).add(document.id));
    this.actionFailure.set(null);
    try {
      await firstValueFrom(this.analysisApi.retryAnalysis(document.id));
      if (this.outdated(version)) {
        return;
      }
      this.analyses.update((all) =>
        new Map(all).set(document.id, { documentId: document.id, state: 'ANALYSING' }),
      );
      this.announceResult.set(false);
      this.listStatus.set($localize`“${document.fileName}:fileName:” is being analysed again.`);
      // Its button goes with the failure: focus stays in the row rather than falling out of the page.
      this.focus(`document-${document.id}`);
      this.followAnalyses(version);
    } catch (error) {
      if (this.outdated(version)) {
        return;
      }
      const failure = apiFailure(error);
      const rejected = (status: number) => failure.kind === 'rejected' && failure.status === status;
      if (rejected(HttpStatusCode.Forbidden)) {
        // Rights come with the list of organizations: loaded again, the button goes.
        await this.organizations.selectAny().catch(() => undefined);
        if (this.outdated(version)) {
          return;
        }
        this.actionFailure.set($localize`You may no longer do this in this organization.`);
      } else if (!rejected(HttpStatusCode.Conflict)) {
        // A conflict means it is no longer failed, as when someone else started it: the line says how
        // it is now, below, and only a line still failed is a failure to say.
        this.actionFailure.set(
          failure.kind === 'rate-limited'
            ? apiFailureMessage(failure)
            : $localize`The analysis of “${document.fileName}:fileName:” could not be started again. Please try again in a few minutes.`,
        );
      }
      // It may have been started again by someone else meanwhile: the line says how it is now, and
      // focus stays in the row should its button go.
      await this.loadAnalyses([document], version);
      if (this.outdated(version)) {
        return;
      }
      if (this.analyses().get(document.id)?.state !== 'FAILED') {
        this.focus(`document-${document.id}`);
      } else if (rejected(HttpStatusCode.Conflict)) {
        this.actionFailure.set(
          $localize`The analysis of “${document.fileName}:fileName:” could not be started again. Please try again in a few minutes.`,
        );
      }
    } finally {
      this.retrying.update((ids) => {
        const rest = new Set(ids);
        rest.delete(document.id);
        return rest;
      });
    }
  }

  /**
   * What the analysis made of these documents, merged into what the list shows. Documents in the
   * trash have no line: their analysis stopped with them.
   */
  private async loadAnalyses(documents: DocumentSummary[], version: number): Promise<void> {
    if (documents.length === 0 || this.view() === 'TRASH') {
      return;
    }
    try {
      // The API answers for up to 100 documents at a time; more are shown after a few pages.
      const ids = documents.map((document) => document.id);
      const chunks = Array.from({ length: Math.ceil(ids.length / ANALYSES_AT_ONCE) }, (_, index) =>
        ids.slice(index * ANALYSES_AT_ONCE, (index + 1) * ANALYSES_AT_ONCE),
      );
      const results = (
        await Promise.all(
          chunks.map((chunk) => firstValueFrom(this.analysisApi.readAnalysisResults(chunk))),
        )
      ).flat();
      if (this.outdated(version)) {
        return;
      }
      const before = this.analyses();
      const all = new Map(before);
      results.forEach((result) => all.set(result.documentId, result));
      this.analyses.set(all);
      const settled = results.filter(
        (result) =>
          before.get(result.documentId)?.state === 'ANALYSING' && result.state !== 'ANALYSING',
      );
      if (settled.length > 0) {
        // One that now needs a person moves into "Action needed": its count follows.
        void this.loadCounts();
        // Said, not only shown: the line changed where the member may not be looking.
        const [first] = settled;
        const name = documents.find((document) => document.id === first.documentId)?.fileName;
        this.announceResult.set(false);
        this.listStatus.set(
          settled.length === 1 && name
            ? `“${name}”: ${analysisLine(first).text}`
            : $localize`Analysed: ${settled.length}:count: documents.`,
        );
      }
      this.followDelay = FOLLOW_MS;
    } catch {
      // The list works without the lines. Asked again later, less often each time, so a server that
      // is down or limits the member is not asked every few seconds.
      this.followDelay = Math.min(this.followDelay * 2, FOLLOW_MAX_MS);
    }
    this.followAnalyses(version);
  }

  /** While a document shown is analysed, asks again after a while, until none is. */
  private followAnalyses(version: number): void {
    clearTimeout(this.analysisTimer);
    if (this.outdated(version)) {
      return;
    }
    const analysing = (this.documents() ?? []).filter(
      (document) => this.analyses().get(document.id)?.state === 'ANALYSING',
    );
    if (analysing.length > 0) {
      this.analysisTimer = setTimeout(
        () => void this.loadAnalyses(analysing, version),
        this.followDelay,
      );
    }
  }

  private focus(id: string): void {
    afterNextRender(() => this.document.getElementById(id)?.focus(), { injector: this.injector });
  }

  private outdated(version: number): boolean {
    return this.destroyRef.destroyed || version !== this.version;
  }
}

/**
 * Where a period begins, in whole days of the member's own time, as the audit log counts them:
 * today from midnight, the last 7 days as today and the 6 before it, this month from its first.
 */
function since(period: Period, now: Date): string | null {
  switch (period) {
    case 'any':
      return null;
    case 'today':
      return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    case 'week':
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).toISOString();
    case 'month':
      return new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  }
}

/**
 * The parts of a name, those matching the term marked, case aside. Compared in place on the name
 * itself: lower-casing can change a name's length ("İ"), which would shift every mark after it.
 */
function nameParts(name: string, query: string | null): { text: string; hit: boolean }[] {
  if (!query) {
    return [{ text: name, hit: false }];
  }
  const wanted = query.toLowerCase();
  const parts: { text: string; hit: boolean }[] = [];
  let start = 0;
  let at = 0;
  while (at + query.length <= name.length) {
    if (name.slice(at, at + query.length).toLowerCase() === wanted) {
      parts.push({ text: name.slice(start, at), hit: false });
      parts.push({ text: name.slice(at, at + query.length), hit: true });
      at += query.length;
      start = at;
    } else {
      at++;
    }
  }
  parts.push({ text: name.slice(start), hit: false });
  return parts.filter((part) => part.text !== '');
}

function cursor(
  uploadedAt: string | null | undefined,
  id: string | null | undefined,
): Cursor | null {
  return uploadedAt && id ? { uploadedAt, id } : null;
}

function dateTimeFormat(
  locale: string,
  timeZone: string | undefined,
  withYear: boolean,
): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    ...(withYear ? { year: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
  });
}
