import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  DATE_PIPE_DEFAULT_OPTIONS,
  DatePipe,
  DOCUMENT,
  formatDate,
  NgTemplateOutlet,
} from '@angular/common';
import { HttpResponse, HttpStatusCode } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  LOCALE_ID,
  signal,
  viewChild,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  AnalysisResult,
  AnalysisService,
  DocumentResponse,
  DocumentsService,
  DocumentSummary,
  InvoiceDetail,
  InvoicesService,
} from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { saveDownload } from '../download';
import { currencyOf, grossOf } from '../invoice/invoice-amounts';
import { money } from '../invoice/invoice-format';
import {
  amountError,
  currencySign,
  DATE_FIELDS,
  editFields,
  isAmount,
  notOnTheDocument,
  periodStart,
  valueGroups,
} from '../invoice/invoice-values';
import { isRate, RateInput, rateError } from '../invoice/rate-input';
import { openInvoiceWindow } from '../invoice/invoice-window';
import { Organizations } from '../organization/organizations';
import { FOCUS_OUTLINE_INSET, focusOnceDrawn } from '../ui/focus';
import {
  ROUND_OVERLAY,
  ROUND_OVERLAY_PANE,
  StatusTone,
  UiAlert,
  UiButton,
  UiDialogs,
  UiDateInput,
  UiFormField,
  UiIcon,
  UiInput,
  UiSelect,
  UiMenu,
  UiMenuItem,
  UiMenuTrigger,
  UiPopover,
  UiStatus,
} from '../ui';
import { actionReasonText, analysisLine, repeatsInvoice, stoppedByAnalysis } from './analysis-line';
import {
  confirmDeletion,
  dateTimeFormat,
  fileSize,
  inDoubt,
  lastDayKept,
  personName,
} from './document-format';
import { PageToolbar } from './page-toolbar';
import { PageZoom } from './page-zoom';
import { PdfPages } from './pdf-pages';

export interface DocumentWindowData {
  document: DocumentSummary;
  /** What the analysis made of it, when the opener knows: it may be newer than the document. */
  analysis?: AnalysisResult;
}

/**
 * What the window did, for the list to say; none when it changed nothing itself. A discarded
 * document comes along, so the list can offer to undo it: the trash keeps it. `document` is the
 * document as the decision left it: null once deleted for good, absent when someone else changed
 * it first and how it is now is unknown.
 */
export interface DocumentWindowResult {
  notice: string;
  discarded?: DocumentSummary;
  document?: DocumentSummary | null;
}

/**
 * Opens a document in its window, from wherever it is listed. Focus goes into the window and comes
 * back to what opened it; Esc and a click outside close it.
 */
export function openDocumentWindow(
  dialog: Dialog,
  document: DocumentSummary,
  analysis?: AnalysisResult,
): DialogRef<DocumentWindowResult, DocumentWindow> {
  return dialog.open<DocumentWindowResult, DocumentWindowData, DocumentWindow>(DocumentWindow, {
    data: { document, analysis },
    ariaModal: true,
    ariaLabelledBy: 'document-window-title',
    autoFocus: 'first-tabbable',
    restoreFocus: true,
    backdropClass: 'bg-ink/45',
    panelClass: ROUND_OVERLAY_PANE,
    // The window sizes itself; the CDK would otherwise cap it at 80vw.
    maxWidth: 'none',
  });
}

/** A decision a member can take on a document, as a button. */
interface Action {
  id: string;
  label: string;
  variant: 'primary' | 'secondary' | 'danger-secondary';
  dialog?: boolean;
  run: () => void;
}

/** What an entered invoice needs at least, with what is said when it is missing (ADR 0049). */
// Amounts and rates, as the analysis reads them: with a decimal comma, the sign may be left out.
const ENTRY_RATES = /(\.rate|discountRate)$/;
/** The invoice's VAT rates, chosen (#526). */
const RATE_FIELD = /^amounts\.rates\[\d+]\.rate$/;
const CURRENCY = 'amounts.currency';
/** The currency an invoice entered by hand is in until another is chosen (#527). */
const ENTRY_CURRENCY = 'EUR';

const ENTRY_NEEDED: Partial<Record<string, () => string>> = {
  'identity.invoiceNumber': () => $localize`Please enter the invoice number.`,
  'identity.invoiceDate': () => $localize`Please enter the invoice date, such as 16.11.2026.`,
  'sender.name': () => $localize`Please enter the sender's name.`,
};

/**
 * A document of the inbox in a window (#267, ADR 0031; design canvas "Belegfenster A"): its pages,
 * what is known about it and what a member may decide about it. A possible duplicate is compared
 * with its original side by side, each with its own state and decisions. A decision on the
 * document itself closes the window and the list says what happened.
 */
@Component({
  selector: 'app-document-window',
  imports: [
    DatePipe,
    NgTemplateOutlet,
    PageToolbar,
    PdfPages,
    RateInput,
    UiAlert,
    UiButton,
    UiDateInput,
    UiFormField,
    UiIcon,
    UiInput,
    UiMenu,
    UiMenuItem,
    UiMenuTrigger,
    UiPopover,
    UiSelect,
    UiStatus,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // 1280px wide (#324); on small or zoomed screens it keeps a gutter and scrolls inside. In full
  // screen it fills the screen, for the pages (#306).
  host: {
    class: 'flex flex-col overflow-y-auto bg-surface',
    '[class]':
      "pages.full() ? 'h-dvh w-screen' : 'w-320 max-w-[calc(100vw-1.5rem)] ' + (comparing() ? 'max-h-[calc(100dvh-1.5rem)] ' : 'h-[calc(100dvh-1.5rem)] ') + round",
    '[style.scroll-padding-top.px]': 'headerHeight()',
    // On a phone the decisions stick to the bottom: what is focused is scrolled clear of them too.
    '[class.max-md:scroll-pb-24]': 'ownActions().length > 0 || entering()',
  },
  template: `
    <!-- Above the page toolbar, which comes after it and scrolls under it on a phone. Stays in view
         while the pages scroll, unless the screen is so short (zoomed) that it would
         take the whole window: then it scrolls away with them. The actions on the file stand before
         the close button; on a phone, where they do not fit beside the title, they take a line of
         their own under it. -->
    <div
      #header
      class="z-20 flex flex-wrap items-start gap-x-3 gap-y-2.5 border-b border-subtle bg-surface py-3.5 pr-3 pl-5 [@media(min-height:32rem)]:sticky [@media(min-height:32rem)]:top-0"
    >
      <div class="flex min-w-0 flex-1 flex-col gap-1.5">
        <!-- Two lines at most; the whole name is the title's tooltip and in the list. -->
        <h2
          id="document-window-title"
          class="line-clamp-2 font-display text-xl font-extrabold wrap-anywhere"
          [attr.title]="document.fileName"
        >
          {{ document.fileName }}
        </h2>
        <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted">
          <ui-status [tone]="tone(document)">{{ stateLabel(document) }}</ui-status>
          <span>{{ fileFacts() }}</span>
        </div>
      </div>
      <!-- Not in the comparison: there two files are shown, and its toolbar holds the decisions. -->
      @if (!comparing()) {
        <div
          class="flex flex-wrap items-center gap-2 self-center max-md:order-last max-md:basis-full"
        >
          <button
            #checksumButton
            uiButton="icon"
            size="small"
            type="button"
            aria-label="Checksum"
            i18n-aria-label
            aria-haspopup="dialog"
            [attr.aria-expanded]="checksumPanel.opened()"
            (click)="checksumPanel.toggle(checksumButton)"
          >
            <ui-icon name="info" [size]="18" />
          </button>
          <ui-popover
            #checksumPanel="uiPopover"
            label="Checksum"
            i18n-label
            edge="end"
            class="w-80 max-w-[calc(100vw-2rem)] gap-2.5 p-4"
            (closed)="checksumClosed()"
          >
            <p class="font-mono text-xs tracking-wider text-muted uppercase" i18n>
              Checksum (SHA-256)
            </p>
            <!-- Whole, to compare with another copy or the audit log; no space around it, as it is
                 selected to copy where the clipboard is refused. -->
            <p #checksum class="font-mono text-xs/relaxed wrap-anywhere">{{ document.sha256 }}</p>
            <button
              uiButton="secondary"
              size="small"
              type="button"
              class="self-start"
              (click)="copyChecksum(checksum)"
              i18n
            >
              Copy the checksum
            </button>
            <p role="status" class="text-sm text-muted empty:hidden">
              @switch (copied()) {
                @case ('copied') {
                  <ng-container i18n>Copied</ng-container>
                }
                @case ('selected') {
                  <ng-container i18n
                    >The checksum is selected: copy it with the keyboard.</ng-container
                  >
                }
              }
            </p>
          </ui-popover>
          <button
            uiButton="secondary"
            size="small"
            type="button"
            [attr.aria-disabled]="downloading() || null"
            (click)="download()"
          >
            <ui-icon name="download" [size]="16" />
            <ng-container i18n>Download the original</ng-container>
          </button>
          <!-- The trash keeps it and the list offers to undo it. Not in full screen, which is for
               the pages: the decisions come back with the window. -->
          @if (discardable() && !pages.full()) {
            <button
              id="discard"
              uiButton="danger-secondary"
              size="small"
              type="button"
              [attr.aria-disabled]="busy() || null"
              (click)="discard()"
              i18n
            >
              Put in the trash
            </button>
          }
        </div>
      }
      <button
        uiButton="icon"
        type="button"
        aria-label="Close"
        i18n-aria-label
        (click)="ref.close()"
      >
        <ui-icon name="close" />
      </button>
    </div>

    <!-- What a decision did or why it failed; empty, it takes no room. -->
    <div id="window-message" tabindex="-1" aria-live="polite" class="outline-none">
      @if (message(); as message) {
        <div class="px-5 pt-4">
          <ui-alert [tone]="message.tone">{{ message.text }}</ui-alert>
        </div>
      }
    </div>

    <!-- On a screen too short for that (a phone held sideways, zoomed in), the window scrolls as
         a whole instead, as the header does not stick there either. -->
    <!-- Beside each other (#393, design canvas version 117): the pages, which scroll on their own
         and keep the window's height, and the details above the decisions, which stay in view at
         the bottom of their column. In one column, on a phone, the window scrolls and the decisions
         stay at its bottom. The comparison has no column: its decisions are in the toolbar. -->
    <div
      [class]="
        comparing()
          ? 'flex flex-wrap'
          : 'grid min-h-0 flex-1 grid-cols-1 max-md:flex-none [@media(max-height:32rem)]:flex-none ' +
            (pages.full()
              ? ''
              : 'md:grid-cols-[minmax(0,1fr)_26rem] md:grid-rows-[minmax(0,1fr)_auto]')
      "
    >
      @if (comparing()) {
        <section
          id="comparison"
          tabindex="-1"
          aria-label="Comparison"
          i18n-aria-label
          class="flex basis-full flex-col bg-ground outline-none"
        >
          <ng-container *ngTemplateOutlet="toolbar" />
          <!-- One zoom for both, so the same spot is side by side. -->
          <div class="grid grid-cols-[repeat(auto-fit,minmax(15rem,1fr))] gap-5 p-5">
            <div
              data-pages
              tabindex="0"
              role="region"
              [attr.aria-label]="newTitle"
              [class]="pagesRegionClasses"
              (keydown)="pages.key($event)"
              (wheel)="pages.wheel($event)"
            >
              @if (file(); as file) {
                <app-pdf-pages
                  [file]="file"
                  [name]="newTitle"
                  [zoom]="pages.zoom()"
                  (pageCount)="pageCount.set($event)"
                  (fitZoom)="pages.fitZoom.set($event)"
                />
              } @else if (fileFailure(); as text) {
                <p role="alert" class="text-sm text-muted">{{ text }}</p>
              } @else {
                <p role="status" class="text-sm text-muted" i18n>Loading the document…</p>
              }
            </div>
            <div class="flex min-w-0 flex-col gap-3">
              <!-- Not decided on the new file believing the original is still in the inbox. -->
              @if (original()?.discardedAt) {
                <p class="text-sm font-bold" i18n>The existing file is in the trash.</p>
              }
              <div
                data-pages
                tabindex="0"
                role="region"
                [attr.aria-label]="existingTitle"
                [class]="pagesRegionClasses"
                (keydown)="pages.key($event)"
                (wheel)="pages.wheel($event)"
              >
                @if (originalFile(); as originalFile) {
                  <app-pdf-pages
                    [file]="originalFile"
                    [name]="existingTitle"
                    [zoom]="pages.zoom()"
                  />
                } @else if (originalFileFailed()) {
                  <p role="alert" class="text-sm text-muted" i18n>
                    The other document could not be loaded.
                  </p>
                } @else {
                  <p role="status" class="text-sm text-muted" i18n>Loading the document…</p>
                }
              </div>
            </div>
          </div>
        </section>
      } @else {
        <div class="flex min-h-0 min-w-0 flex-col bg-ground md:row-span-2">
          @if (!fileFailure()) {
            <ng-container *ngTemplateOutlet="toolbar" />
          }
          <div
            data-pages
            tabindex="0"
            role="region"
            aria-label="Pages"
            i18n-aria-label
            class="min-h-0 flex-1 overflow-auto p-5"
            [class.max-md:h-[min(26rem,70dvh)]]="!pages.full()"
            [class.max-md:flex-none]="!pages.full()"
            [class]="pagesRegionClasses"
            (keydown)="pages.key($event)"
            (wheel)="pages.wheel($event)"
          >
            <!-- As wide as there is room, up to a readable page; zoomed, as wide as the zoom asks. -->
            <div
              class="mx-auto w-full"
              [class.max-w-160]="pages.zoom() === null && !pages.full()"
              [class.max-w-240]="pages.zoom() === null && pages.full()"
            >
              @if (file(); as file) {
                <app-pdf-pages
                  [file]="file"
                  [zoom]="pages.zoom()"
                  (pageCount)="pageCount.set($event)"
                  (fitZoom)="pages.fitZoom.set($event)"
                  (visiblePage)="visiblePage.set($event)"
                />
              } @else if (fileFailure(); as text) {
                <p
                  role="alert"
                  class="rounded-md border border-line bg-surface p-4 text-sm text-muted"
                >
                  {{ text }}
                </p>
              } @else {
                <p role="status" class="text-sm text-muted" i18n>Loading the document…</p>
              }
            </div>
          </div>
        </div>
        <!-- Full screen is for the pages; the decisions come back with the window. -->
        @if (!pages.full()) {
          <!-- Scrolls on its own on a wide screen: focusable, so the keyboard can scroll it too. -->
          <aside
            aria-label="About the document"
            i18n-aria-label
            tabindex="0"
            class="min-h-0 min-w-0 border-subtle md:overflow-y-auto md:border-l"
            [class]="pagesRegionClasses"
          >
            <div class="flex flex-col gap-4.5 p-5">
              @if (entering()) {
                <!-- The invoice the analysis cannot read, field by field as the edit form has them
                     (#348, ADR 0049, design canvas version 126, "Gestoppter Beleg"). -->
                <form
                  id="invoice-entry"
                  class="flex flex-col gap-4"
                  aria-labelledby="entry-title"
                  novalidate
                  (submit)="$event.preventDefault(); saveEntry()"
                  (keydown.escape)="escapeEntry($event)"
                >
                  <h3 id="entry-title" class="font-bold" i18n>Enter the invoice by hand</h3>
                  <p class="text-sm text-muted" i18n>
                    Values marked * are needed. Everything else as it stands on the document.
                  </p>
                  @if (entryRepeats()) {
                    <div id="entry-repeats" tabindex="-1" class="outline-none">
                      <ui-alert tone="danger" i18n
                        >This invoice is here already: the same sender, number and date.</ui-alert
                      >
                    </div>
                  }
                  <!-- Grouped as the edit form is: the identity open, the others to open (product
                       owner, 2026-11-25). -->
                  <div class="overflow-hidden rounded-lg border border-subtle">
                    @for (group of entryGroups(); track group.key) {
                      <div class="border-subtle not-first:border-t">
                        <h4>
                          <button
                            type="button"
                            [id]="'entry-head-' + group.key"
                            class="flex w-full cursor-pointer items-center gap-2 bg-ground px-3.5 py-2.5 text-left font-mono text-xs tracking-wider text-muted uppercase hover:bg-subtle hover:text-ink"
                            [class]="insetOutline"
                            [attr.aria-expanded]="entryOpen().has(group.key)"
                            [attr.aria-controls]="'entry-group-' + group.key"
                            (click)="toggleEntryGroup(group.key)"
                          >
                            <ui-icon
                              name="expand"
                              [size]="14"
                              class="shrink-0 transition-transform motion-reduce:transition-none"
                              [class.-rotate-90]="!entryOpen().has(group.key)"
                            />
                            <span class="flex-1">{{ group.label }}</span>
                          </button>
                        </h4>
                        @if (entryOpen().has(group.key)) {
                          <fieldset
                            [id]="'entry-group-' + group.key"
                            class="flex flex-col gap-3 border-t border-subtle px-3.5 py-3.5"
                          >
                            <legend class="sr-only">{{ group.label }}</legend>
                            @for (field of group.fields; track field.field) {
                              <ui-form-field
                                [label]="field.label"
                                [required]="field.needed"
                                [hint]="field.hint"
                                [error]="entryError(field.field)"
                              >
                                @if (field.rate) {
                                  <app-rate-input
                                    [field]="field.field"
                                    [value]="entry()[field.field] ?? ''"
                                    [none]="notOnTheDocument"
                                    (changed)="typeEntry(field.field, $event)"
                                  />
                                } @else if (field.options) {
                                  <select
                                    uiSelect
                                    [attr.data-field]="field.field"
                                    (change)="typeEntry(field.field, $any($event.target).value)"
                                  >
                                    @for (option of field.options; track option.value) {
                                      <option
                                        [value]="option.value"
                                        [selected]="
                                          (field.currency
                                            ? entryCurrency()
                                            : (entry()[field.field] ?? '')) === option.value
                                        "
                                      >
                                        {{ option.label }}
                                      </option>
                                    }
                                  </select>
                                } @else if (dateField(field.field)) {
                                  <!-- Digits typed or a day picked (#419); the day the document
                                       arrived is marked, and a period's end shades it from its start. -->
                                  <ui-date-input
                                    [label]="field.label"
                                    [marked]="document.uploadedAt"
                                    markedLabel="The document arrived"
                                    i18n-markedLabel
                                    [from]="periodStart(field.field, entry())"
                                  >
                                    <input
                                      uiInput
                                      [attr.data-field]="field.field"
                                      [attr.aria-required]="field.needed || null"
                                      [value]="entry()[field.field] ?? ''"
                                      (input)="typeEntry(field.field, $any($event.target).value)"
                                    />
                                  </ui-date-input>
                                } @else if (field.amount) {
                                  <!-- A number, the currency chosen above beside it (#527). -->
                                  <div class="relative">
                                    <input
                                      uiInput
                                      [attr.data-field]="field.field"
                                      class="pr-16 text-right tabular-nums"
                                      inputmode="decimal"
                                      maxlength="30"
                                      [value]="entry()[field.field] ?? ''"
                                      (input)="typeEntry(field.field, $any($event.target).value)"
                                    />
                                    <span
                                      aria-hidden="true"
                                      class="pointer-events-none absolute inset-y-px right-px flex w-12 items-center justify-center rounded-r-md border-l border-line bg-ground text-sm font-bold text-muted"
                                      >{{ currencySign(entryCurrency()) }}</span
                                    >
                                  </div>
                                } @else {
                                  <input
                                    uiInput
                                    [attr.data-field]="field.field"
                                    [attr.aria-required]="field.needed || null"
                                    maxlength="500"
                                    [value]="entry()[field.field] ?? ''"
                                    (input)="typeEntry(field.field, $any($event.target).value)"
                                  />
                                }
                              </ui-form-field>
                            }
                          </fieldset>
                        }
                      </div>
                    }
                  </div>
                </form>
              } @else {
                @if (inDoubt()) {
                  <ui-alert tone="attention">
                    <div class="flex flex-col gap-2">
                      <strong i18n>Possibly a duplicate</strong>
                      <span class="font-normal">{{ doubt() }}</span>
                      @if (document.duplicateOf) {
                        <button
                          id="compare"
                          uiButton="secondary"
                          size="small"
                          type="button"
                          class="mt-1 self-start"
                          (click)="compare()"
                          i18n
                        >
                          Compare with the original
                        </button>
                      }
                      @if (!canEdit()) {
                        <span class="font-normal" i18n
                          >Accountants, administrators and owners decide whether it stays.</span
                        >
                      }
                    </div>
                  </ui-alert>
                }
                <!-- A copy in doubt is decided on first; the analysis stops only a document kept. -->
                <!-- The analysis cannot read it: said, with what a person can do then (ADR 0049). -->
                @if (unread(); as unread) {
                  <ui-alert tone="attention">
                    <div class="flex flex-col gap-2">
                      <span class="font-normal">{{ unread }}</span>
                      @if (enterable()) {
                        <span class="font-normal" i18n>You can enter the invoice by hand.</span>
                      }
                    </div>
                  </ui-alert>
                }
                @if (!inDoubt() && !document.discardedAt && actionReason(); as reason) {
                  <ui-alert tone="attention">
                    <div class="flex flex-col gap-2">
                      <strong i18n>Action needed</strong>
                      <span class="font-normal">{{ reason }}</span>
                      <!-- The same invoice in another file: compared as a copy is (#343). -->
                      @if (repeatedDocumentId()) {
                        <button
                          id="compare"
                          uiButton="secondary"
                          size="small"
                          type="button"
                          class="mt-1 self-start"
                          (click)="compare()"
                          i18n
                        >
                          Compare with the original
                        </button>
                      }
                    </div>
                  </ui-alert>
                }
                <!-- What the analysis made of it, first: the list's line, with the invoice to open
                     (design canvas "Eingang modal A", product owner 2026-11-28). -->
                @if (result(); as result) {
                  <section
                    aria-labelledby="result-title"
                    class="flex flex-col gap-1.5 rounded-lg border border-line p-4"
                  >
                    <h3
                      id="result-title"
                      class="font-mono text-xs tracking-wider text-muted uppercase"
                      i18n
                    >
                      Recognised from it
                    </h3>
                    @if (result.invoice; as invoice) {
                      <p class="font-semibold wrap-anywhere">{{ invoice.title }}</p>
                      @if (invoiceFacts(); as facts) {
                        <p class="text-sm text-muted wrap-anywhere">{{ facts }}</p>
                      }
                      @if (invoiceStatus(); as status) {
                        <ui-status class="self-start" [tone]="status.tone">{{
                          status.label
                        }}</ui-status>
                      }
                      @if (invoice.id) {
                        <button
                          id="open-invoice"
                          uiButton="secondary"
                          size="small"
                          type="button"
                          aria-haspopup="dialog"
                          class="mt-1.5 w-full"
                          (click)="openInvoice()"
                          i18n
                        >
                          Open the invoice
                        </button>
                      }
                    } @else {
                      <p class="text-sm wrap-anywhere">{{ result.text }}</p>
                    }
                  </section>
                }
                <section aria-labelledby="archive-title" class="flex flex-col gap-2.5">
                  <h3
                    id="archive-title"
                    class="font-mono text-xs tracking-wider text-muted uppercase"
                    i18n
                  >
                    Archive
                  </h3>
                  <dl class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-sm">
                    <dt class="text-xs text-muted" i18n>Uploaded by</dt>
                    <dd class="wrap-anywhere">{{ uploader(document) }}</dd>
                    <dt class="text-xs text-muted" i18n>On</dt>
                    <dd>{{ uploadedAt }}</dd>
                    <dt class="text-xs text-muted" i18n>File</dt>
                    <dd class="wrap-anywhere">{{ document.fileName }}</dd>
                    <dt class="text-xs text-muted" i18n>Size</dt>
                    <dd>{{ sizeFacts() }}</dd>
                    @if (invoiceChecked()) {
                      <dt class="text-xs text-muted" i18n>Invoice</dt>
                      <dd i18n>Checked: the document stays until the check is taken back.</dd>
                    }
                    @if (document.discardedAt; as discardedAt) {
                      <dt class="text-xs text-muted" i18n>In the trash</dt>
                      <dd i18n>
                        since {{ discardedAt | date: 'mediumDate' }}, deleted after
                        {{ lastDay(discardedAt) }}
                      </dd>
                    }
                  </dl>
                  <!-- GoBD: the uploaded file is kept as it came; the checksum proves it. -->
                  <p class="text-sm text-muted" i18n>The original stays archived unchanged.</p>
                </section>
              }
            </div>
          </aside>
          <!-- Under the details on a wide screen; across the window's bottom in one column. None
               without a decision to take. -->
          @if (ownActions().length > 0) {
            <!-- As tall as the row under the pages, so the two lines above them meet. Sticks only
                 where there is room for it, as the header does: zoomed far in, it would
               cover too much of the window. Two decisions stand at either end, one at the right; on a
               phone, where two do not fit side by side, each takes the whole width. -->
            <div
              role="group"
              aria-label="Decisions"
              i18n-aria-label
              [class]="ownActions().length > 1 ? 'justify-between' : 'justify-end'"
              class="z-10 flex flex-wrap items-center gap-2 border-t border-subtle bg-surface px-5 py-2.5 max-md:shadow-card md:border-l max-md:[@media(min-height:32rem)]:sticky max-md:[@media(min-height:32rem)]:bottom-0"
            >
              @for (action of ownActions(); track action.id) {
                <button
                  [id]="action.id"
                  [uiButton]="action.variant"
                  size="small"
                  [class.max-md:w-full]="ownActions().length > 1"
                  type="button"
                  [attr.aria-haspopup]="action.dialog ? 'dialog' : null"
                  [attr.aria-disabled]="busy() || null"
                  (click)="action.run()"
                >
                  {{ action.label }}
                </button>
              }
            </div>
          }
          @if (entering()) {
            <!-- Where the decisions stand, as tall as they are, so the lines still meet. -->
            <div
              role="group"
              aria-label="Entering the invoice"
              i18n-aria-label
              class="z-10 flex flex-wrap items-center justify-between gap-2 border-t border-subtle bg-surface px-5 py-2.5 max-md:shadow-card md:border-l max-md:[@media(min-height:32rem)]:sticky max-md:[@media(min-height:32rem)]:bottom-0"
            >
              <button
                uiButton="secondary"
                size="small"
                type="button"
                class="max-md:w-full"
                (click)="cancelEntry()"
                i18n
              >
                Cancel
              </button>
              <!-- The form's own submit, though it stands in the bar. -->
              <button
                uiButton="primary"
                size="small"
                type="submit"
                form="invoice-entry"
                class="max-md:w-full"
                [attr.aria-disabled]="busy() || null"
                i18n
              >
                Save
              </button>
            </div>
          }
        }
      }
    </div>

    <!-- Above the pages: the zoom, and in the comparison the decisions on the new file and a menu
         for the existing one (design canvas "Belegfenster A · Zoom", #306). -->
    <ng-template #toolbar>
      <!-- Only the comparison scrolls the window under it; elsewhere the pages scroll on their own. -->
      <app-page-toolbar [pages]="pages" [sticky]="comparing()" [stickyTop]="headerHeight()">
        @if (comparing()) {
          @for (action of compareActions(); track action.id) {
            <button
              [id]="action.id"
              [uiButton]="action.variant"
              size="small"
              type="button"
              [attr.aria-haspopup]="action.dialog ? 'dialog' : null"
              [attr.aria-disabled]="busy() || null"
              (click)="action.run()"
            >
              {{ action.label }}
            </button>
          }
          <button
            uiButton="icon"
            size="small"
            type="button"
            id="existing-menu"
            aria-label="More on the existing file"
            i18n-aria-label
            [uiMenuTrigger]="existingMenu"
          >
            <ui-icon name="more" [size]="16" [strokeWidth]="3" />
          </button>
          <ui-menu
            #existingMenu="ngMenu"
            edge="end"
            class="w-72"
            [attr.aria-label]="existingMenuName()"
            (itemSelected)="onExisting($event)"
          >
            @if (original(); as original) {
              <div class="px-2.5 pt-1.5 pb-2 text-xs text-muted wrap-anywhere" aria-hidden="true">
                {{ existingTitle }} · {{ original.fileName }}
              </div>
            }
            <button uiMenuItem type="button" value="open" [disabled]="!original()" i18n>
              Open the existing file
            </button>
            @for (action of originalActions(); track action.id) {
              <button uiMenuItem type="button" [value]="action.id" [disabled]="busy()">
                {{ action.label }}
              </button>
            }
          </ui-menu>
        } @else if (pageCount(); as count) {
          <span class="text-sm text-muted" i18n>Page {{ visiblePage() }} of {{ count }}</span>
        }
      </app-page-toolbar>
    </ng-template>
  `,
})
export class DocumentWindow {
  protected readonly ref = inject<DialogRef<DocumentWindowResult>>(DialogRef);
  protected readonly round = ROUND_OVERLAY;
  private readonly data = inject<DocumentWindowData>(DIALOG_DATA);
  protected readonly document = this.data.document;
  private readonly api = inject(DocumentsService);
  private readonly analysisApi = inject(AnalysisService);
  private readonly organizations = inject(Organizations);
  private readonly dialogs = inject(UiDialogs);
  private readonly locale = inject(LOCALE_ID);
  private readonly invoices = inject(InvoicesService);
  private readonly timezone = inject(DATE_PIPE_DEFAULT_OPTIONS, { optional: true })?.timezone;
  private readonly page = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly dialog = inject(Dialog);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly header = viewChild.required<ElementRef<HTMLElement>>('header');
  /** The header's height: where the window scrolls, what is focused scrolls clear of it. */
  protected readonly headerHeight = signal(0);
  protected readonly newTitle = $localize`New file`;
  protected readonly existingTitle = $localize`Existing file`;
  /** With the year, as the archive gives the exact moment: such as 28.11.2026, 12:39. */
  protected readonly uploadedAt = dateTimeFormat(this.locale, this.timezone, true).format(
    new Date(this.document.uploadedAt),
  );
  protected readonly canEdit = computed(() => this.organizations.can('EDIT_DOCUMENTS'));
  protected readonly canDelete = computed(() => this.organizations.can('DELETE_DOCUMENTS'));
  protected readonly inDoubt = () => inDoubt(this.document);

  private readonly response = signal<HttpResponse<Blob> | null>(null);
  protected readonly file = computed(() => this.response()?.body ?? null);
  protected readonly fileFailure = signal<string | null>(null);
  protected readonly pageCount = signal<number | null>(null);
  /** The document this one was found to be a copy of, as it is now. */
  protected readonly original = signal<DocumentSummary | null>(null);
  protected readonly originalFile = signal<Blob | null>(null);
  protected readonly originalFileFailed = signal(false);
  protected readonly comparing = signal(false);
  protected readonly busy = signal(false);
  protected readonly downloading = signal(false);
  protected readonly message = signal<{ text: string; tone: 'success' | 'danger' } | null>(null);
  /** Whether it changed another document, such as the original: the list then reloads. */
  readonly changed = signal(false);

  /** The zoom of the pages (#306), keeping the spot in the middle of what scrolls them. */
  // In the comparison the window scrolls both sides; one document's pages scroll on their own
  // (#393), as in the invoice window, so its spot is kept in its own region.
  protected readonly pages = new PageZoom(this.injector, () =>
    Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('[data-pages]')).map((area) =>
      this.comparing()
        ? { vertical: this.host.nativeElement, horizontal: area, content: area }
        : {
            vertical: area,
            horizontal: area,
            content: (area.firstElementChild as HTMLElement | null) ?? area,
          },
    ),
  );
  protected readonly visiblePage = signal(1);
  protected readonly pagesRegionClasses =
    'min-w-0 overflow-x-auto rounded-sm outline-none focus-visible:outline-2 ' +
    'focus-visible:-outline-offset-2 focus-visible:outline-accent';

  protected readonly doubt = computed(() => {
    const original = this.original();
    if (!original) {
      return $localize`Exactly this file was uploaded before.`;
    }
    const name = this.uploader(original);
    // As the date pipe shows the other dates of the window.
    const at = formatDate(original.uploadedAt, 'short', this.locale, this.timezone);
    // Not discarded believing the original is still in the inbox (review of #292).
    return original.discardedAt
      ? $localize`${name}:name: uploaded the same file on ${at}:at:. The original is in the trash.`
      : $localize`${name}:name: uploaded the same file on ${at}:at:.`;
  });

  protected readonly sizeFacts = computed(() => {
    const size = fileSize(this.document.size, this.locale);
    const pages = this.pageCount();
    if (pages === null) {
      return size;
    }
    return pages === 1
      ? $localize`${size}:size: · 1 page`
      : $localize`${size}:size: · ${pages}:pages: pages`;
  });

  /**
   * What the analysis made of the document, as the inbox's line says it: the invoice with what is
   * needed to open it, or the line alone. None where an alert above says it already, nor without an
   * analysis, as the inbox shows none then.
   */
  protected readonly result = computed(() => {
    const analysis = this.analysisOf(this.document);
    if (!analysis || this.document.discardedAt) {
      return null;
    }
    const line = analysisLine(analysis);
    if (analysis.state === 'INVOICE') {
      return {
        text: line.text,
        invoice: {
          id: analysis.invoiceId ?? null,
          title: analysis.number
            ? $localize`Invoice ${analysis.number}:number:`
            : $localize`Invoice without a number`,
          number: analysis.number ?? null,
          sender: analysis.sender ?? null,
        },
      };
    }
    return this.unread() || (!this.inDoubt() && this.actionReason())
      ? null
      : { text: line.text, invoice: null };
  });

  /** The invoice the analysis made of it, for its amount and status; read when the window opens. */
  private readonly invoice = signal<InvoiceDetail | null>(null);
  private invoiceReads = 0;
  /** Whether its invoice is checked: as read since, such as after checking it from here, else as listed. */
  protected readonly invoiceChecked = computed(() => {
    const invoice = this.invoice();
    return invoice ? invoice.checked != null : !!this.document.invoiceChecked;
  });

  /** "Kaiser Bürobedarf GmbH · 291,88 €", as far as the invoice says it. */
  protected readonly invoiceFacts = computed(() => {
    const sender = this.result()?.invoice?.sender;
    const invoice = this.invoice();
    const gross = invoice ? grossOf(invoice) : null;
    const amount =
      invoice && gross !== null ? money(gross, currencyOf(invoice), this.locale) : null;
    return [sender, amount].filter(Boolean).join(' · ') || null;
  });

  /** As the invoice window and the list of invoices say it. */
  protected readonly invoiceStatus = computed<{ label: string; tone: StatusTone } | null>(() => {
    const invoice = this.invoice();
    if (!invoice) {
      return null;
    }
    if (invoice.checked) {
      return { label: $localize`Checked`, tone: 'success' };
    }
    return invoice.status === 'ACTION_NEEDED'
      ? { label: $localize`Action needed`, tone: 'attention' }
      : { label: $localize`To check`, tone: 'info' };
  });

  /** Whether copying the checksum worked, or it was selected to copy by hand. */
  protected readonly copied = signal<'copied' | 'selected' | null>(null);
  private checksumClosings = 0;

  protected checksumClosed(): void {
    this.checksumClosings++;
    this.copied.set(null);
  }

  protected readonly fileFacts = computed(() => `PDF · ${this.sizeFacts()}`);

  /** The decisions on this document, by its state and what the member may do. */
  protected readonly ownActions = computed<Action[]>(() => {
    if (!this.canEdit() || this.entering()) {
      return [];
    }
    if (this.document.discardedAt) {
      const restore: Action = {
        id: 'restore',
        label: $localize`Restore`,
        variant: 'primary',
        run: () => void this.restore(),
      };
      return this.canDelete()
        ? [
            restore,
            {
              id: 'delete',
              label: $localize`Delete for good…`,
              variant: 'danger-secondary',
              dialog: true,
              run: () => void this.deleteForGood(),
            },
          ]
        : [restore];
    }
    // The trash stands in the header (product owner, 2026-11-28): the bar holds the rest.
    // The analysis cannot read it: a person enters its invoice (#348, ADR 0049).
    if (this.enterable()) {
      return [
        {
          id: 'enter-by-hand',
          label: $localize`Enter by hand`,
          variant: 'primary',
          run: () => this.startEntry(),
        },
      ];
    }
    // The analysis stopped it as no invoice or a repeat: a person may say it is one (#348, ADR 0048).
    if (!this.inDoubt() && this.stoppedAs()) {
      return [
        {
          id: 'take-as-invoice',
          label: $localize`Take as an invoice`,
          variant: 'primary',
          dialog: true,
          run: () => void this.takeAsInvoice(),
        },
      ];
    }
    return this.inDoubt()
      ? [
          {
            id: 'keep',
            label: $localize`Keep: a document of its own`,
            variant: 'primary',
            run: () => void this.keep(),
          },
        ]
      : [];
  });

  /**
   * Whether a member may put it in the trash here. A checked invoice keeps its document until the
   * check is taken back (ADR 0046).
   */
  protected readonly discardable = computed(
    () =>
      this.canEdit() && !this.entering() && !this.document.discardedAt && !this.invoiceChecked(),
  );

  /** In the comparison, the decisions on the new file, named after the file, not a voucher. */
  protected readonly compareActions = computed<Action[]>(() => {
    const repeats = !!this.repeatedDocumentId();
    if (!this.canEdit() || (!repeats && !this.inDoubt())) {
      return [];
    }
    const discard: Action[] = this.invoiceChecked()
      ? []
      : [
          {
            id: 'discard',
            label: $localize`Put the new file in the trash`,
            variant: 'danger-secondary',
            run: () => void this.discard(),
          },
        ];
    // A copy is kept as a document of its own; the same invoice again is taken as one (ADR 0048).
    const decide: Action = repeats
      ? {
          id: 'take-as-invoice',
          label: $localize`Take as an invoice`,
          variant: 'primary',
          dialog: true,
          run: () => void this.takeAsInvoice(),
        }
      : {
          id: 'keep',
          label: $localize`Keep the new file`,
          variant: 'primary',
          run: () => void this.keep(),
        };
    return [...discard, decide];
  });

  /** The decisions on the original, which stays in the window: the copy is still to be decided. */
  protected readonly originalActions = computed<Action[]>(() => {
    const original = this.original();
    // The invoice it repeats is decided on in its own window: only opened from here.
    if (!original || !this.canEdit() || this.repeatedDocumentId()) {
      return [];
    }
    if (!original.discardedAt) {
      return original.invoiceChecked
        ? []
        : [
            {
              id: 'discard-original',
              label: $localize`Put the existing file in the trash`,
              variant: 'danger-secondary',
              run: () => void this.discardOriginal(original),
            },
          ];
    }
    const restore: Action = {
      id: 'restore-original',
      label: $localize`Restore the existing file`,
      variant: 'secondary',
      run: () => void this.restoreOriginal(original),
    };
    return this.canDelete()
      ? [
          restore,
          {
            id: 'delete-original',
            label: $localize`Delete the existing file for good…`,
            variant: 'danger-secondary',
            dialog: true,
            run: () => void this.deleteOriginal(original),
          },
        ]
      : [restore];
  });

  // Settles once the file shown has loaded or failed to; a download waits for it.
  private readonly fileLoaded: Promise<void>;
  private loadingOriginalFile = false;

  constructor() {
    // Typed values are not lost to a click beside the window, nor a decision under way: derived
    // here, so no path leaves it open while either holds.
    effect(() => (this.ref.disableClose = this.entering() || this.busy()));
    // Measured, not assumed: a long name or larger text makes the header taller.
    afterNextRender(() => {
      if (typeof ResizeObserver === 'undefined') {
        return;
      }
      const header = this.header().nativeElement;
      const observer = new ResizeObserver(() => this.headerHeight.set(header.offsetHeight));
      observer.observe(header);
      this.destroyRef.onDestroy(() => observer.disconnect());
    });
    this.fileLoaded = this.loadFile();
    // The kind of a document that is no invoice, and the invoice one repeats, come from its
    // analysis: asked for unless given.
    if (
      !this.data.analysis &&
      (this.document.actionReason === 'NOT_AN_INVOICE' ||
        this.document.actionReason === 'REPEATS_INVOICE') &&
      !this.document.discardedAt
    ) {
      void this.loadAnalysis();
    }
    if (this.document.duplicateOf && this.inDoubt()) {
      void this.loadOriginal(this.document.duplicateOf);
    }
    const invoiceId = this.result()?.invoice?.id;
    if (invoiceId) {
      void this.loadInvoice(invoiceId);
    }
  }

  /** Its amount and status; without them the result names the invoice and its sender only. */
  private async loadInvoice(id: string): Promise<void> {
    // Only the latest read counts: one from when the window opened may answer after the one made
    // once the invoice was checked.
    const read = ++this.invoiceReads;
    try {
      const invoice = await firstValueFrom(this.invoices.getInvoice(id));
      if (!this.destroyRef.destroyed && read === this.invoiceReads) {
        this.invoice.set(invoice);
      }
    } catch {
      // The result still names the invoice and opens it; its window says what went wrong there.
    }
  }

  /** The invoice in its window over this one, as the inbox's line opens it. */
  protected openInvoice(): void {
    const invoice = this.result()?.invoice;
    if (!invoice?.id) {
      return;
    }
    const ref = openInvoiceWindow(this.dialog, {
      id: invoice.id,
      documentId: this.document.id,
      number: invoice.number,
      sender: invoice.sender,
    });
    // Taken now: the CDK lets go of the component once the window closes.
    const window = ref.componentInstance;
    // Closed with this one, as the inbox closes its windows on a sign-out or an organization switch.
    const closeWithThis = this.destroyRef.onDestroy(() => ref.close());
    ref.closed.subscribe((done) => {
      closeWithThis();
      if (done?.discarded && !this.destroyRef.destroyed) {
        // Its document went to the trash with it: this window has nothing left to decide on, and
        // closes as its own discard does, for the list to read again and offer to undo it.
        this.ref.close({
          notice: $localize`“${this.document.fileName}:fileName:” is in the trash.`,
          discarded: this.document,
          document: this.now(done.discarded),
        });
        return;
      }
      // A check or a correction changes what the list and the result say: both read it again.
      if (window?.changed() && !this.destroyRef.destroyed) {
        this.changed.set(true);
        void this.loadInvoice(invoice.id!);
      }
    });
  }

  /** Copied to compare elsewhere; where the browser refuses, selected to copy by hand. */
  protected async copyChecksum(checksum: HTMLElement): Promise<void> {
    this.copied.set(null);
    const closings = this.checksumClosings;
    try {
      await navigator.clipboard.writeText(this.document.sha256);
      // Not for a panel closed meanwhile: opened again, it would say so before anything was copied.
      if (!this.destroyRef.destroyed && closings === this.checksumClosings) {
        // After the empty line is drawn: the same words again are a change, so they are read out again.
        afterNextRender(() => this.copied.set('copied'), { injector: this.injector });
      }
    } catch {
      if (this.destroyRef.destroyed || closings !== this.checksumClosings) {
        return;
      }
      this.page.getSelection()?.selectAllChildren(checksum);
      this.copied.set('selected');
    }
  }

  /** Why the analysis stopped the document, in words; with its kind once that is known. */
  protected readonly actionReason = computed(() => this.reasonFrom(this.analysisOf(this.document)));

  private reasonFrom(analysis: AnalysisResult | undefined): string | null {
    // The invoice it repeats is named only by its analysis.
    return analysis &&
      stoppedByAnalysis(this.document, analysis) &&
      (!this.document.actionReason || analysis.state === 'REPEATS_INVOICE')
      ? analysisLine(analysis).text
      : actionReasonText(this.document, analysis?.kind);
  }

  /** What the analysis made of the document: what it took it for, or the invoice it repeats. */
  private async loadAnalysis(): Promise<void> {
    try {
      const [result] = await firstValueFrom(
        this.analysisApi.readAnalysisResults([this.document.id]),
      );
      if (this.destroyRef.destroyed || !result) {
        return;
      }
      this.readAnalysis.set(result);
    } catch {
      // The reason stands without the kind or the invoice it repeats, and nothing to compare.
    }
  }

  private stopped(document: DocumentSummary): boolean {
    return stoppedByAnalysis(document, this.analysisOf(document));
  }

  /** What the analysis made of this document, as given or, without that, read on opening. */
  private readonly readAnalysis = signal<AnalysisResult | undefined>(undefined);

  // The analysis given applies to this document only, not to an original shown beside it.
  private analysisOf(document: DocumentSummary): AnalysisResult | undefined {
    // One read here is newer than the one the list gave.
    return document.id === this.document.id
      ? (this.readAnalysis() ?? this.data.analysis)
      : undefined;
  }

  /** The document of the invoice this one repeats (#343), to compare with while it is there. */
  protected readonly repeatedDocumentId = computed(() => {
    const analysis = this.analysisOf(this.document);
    return !this.inDoubt() &&
      !this.document.discardedAt &&
      this.stoppedAs() === 'REPEATS_INVOICE' &&
      analysis?.state === 'REPEATS_INVOICE'
      ? (analysis.repeatsDocumentId ?? null)
      : null;
  });

  protected tone(document: DocumentSummary): StatusTone {
    if (document.discardedAt) {
      return 'quiet';
    }
    return document.state === 'NEEDS_ATTENTION' || this.stopped(document) ? 'attention' : 'info';
  }

  protected stateLabel(document: DocumentSummary): string {
    if (document.discardedAt) {
      return $localize`In the trash`;
    }
    if (
      document.state === 'NEEDS_ATTENTION' ||
      repeatsInvoice(document, this.analysisOf(document))
    ) {
      return $localize`Duplicate`;
    }
    return this.stopped(document) ? $localize`Action needed` : $localize`Received`;
  }

  protected uploader(document: DocumentSummary): string {
    return personName(document.uploadedBy) ?? $localize`Former member`;
  }

  protected lastDay(discardedAt: string): string {
    return lastDayKept(discardedAt, this.locale);
  }

  protected readonly existingMenuName = computed(() => {
    const original = this.original();
    return original ? `${this.existingTitle} · ${original.fileName}` : this.existingTitle;
  });

  protected onExisting(value: string): void {
    if (value === 'open') {
      void this.openExisting();
      return;
    }
    this.originalActions()
      .find((action) => action.id === value)
      ?.run();
  }

  /** The existing file in a window of its own, over this one, with all its decisions. */
  private async openExisting(): Promise<void> {
    const original = this.original();
    if (!original) {
      return;
    }
    const done = await firstValueFrom(openDocumentWindow(this.dialog, original).closed);
    if (!done || this.destroyRef.destroyed) {
      return;
    }
    if (done.document === null && this.repeatedDocumentId()) {
      // The invoice it repeated is gone with its document; the list shows this one as it now is.
      this.ref.close({
        notice: $localize`“${original.fileName}:fileName:” was deleted for good. The audit log notes that the file existed.`,
        document: this.document,
      });
      return;
    }
    if (done.document === null) {
      // Gone for good: nothing left to compare, and the copy is a document of its own then.
      this.ref.close({
        notice: $localize`“${original.fileName}:fileName:” was deleted for good. “${this.document.fileName}:copy:” is now a document of its own.`,
        document: { ...this.document, state: 'RECEIVED' },
      });
      return;
    }
    this.changed.set(true);
    if (done.document) {
      this.original.set(done.document);
    }
    if (this.repeatedDocumentId()) {
      // What the analysis says of the invoice it repeats, such as now in the trash, read anew.
      void this.loadAnalysis();
    }
    this.message.set({ text: done.notice, tone: 'success' });
    this.focus('window-message');
  }

  protected compare(): void {
    this.comparing.set(true);
    this.focus('comparison');
    const original = this.inDoubt() ? this.document.duplicateOf : this.repeatedDocumentId();
    if (original && !this.original() && !this.loadingOriginal && this.repeatedDocumentId()) {
      // A copy's original is read when the window opens; a repeated invoice's document only here.
      void this.loadOriginal(original);
    }
    if (original && !this.originalFile() && !this.loadingOriginalFile) {
      void this.loadOriginalFile(original);
    }
  }

  protected async download(): Promise<void> {
    if (this.downloading()) {
      return;
    }
    // The file shown is the original as it was uploaded; it is fetched again only if it could not be.
    await this.fileLoaded;
    const shown = this.response();
    if (this.destroyRef.destroyed) {
      return;
    }
    if (shown) {
      saveDownload(this.page, shown, this.document.fileName);
      return;
    }
    this.downloading.set(true);
    this.message.set(null);
    try {
      const response = await firstValueFrom(
        this.api.downloadDocument(this.document.id, 'response'),
      );
      if (!this.destroyRef.destroyed) {
        saveDownload(this.page, response, this.document.fileName);
      }
    } catch (error) {
      if (!this.destroyRef.destroyed) {
        this.fail(apiFailureMessage(apiFailure(error)));
      }
    } finally {
      if (!this.destroyRef.destroyed) {
        this.downloading.set(false);
      }
    }
  }

  /** At once: the trash keeps it, and the list offers to undo it (design canvas "Belegfenster A"). */
  protected discard(): Promise<void> {
    return this.act(
      () => firstValueFrom(this.api.discardDocument(this.document.id)),
      (answer) =>
        this.ref.close({
          notice: $localize`“${this.document.fileName}:fileName:” is in the trash.`,
          discarded: this.document,
          document: this.now(answer),
        }),
    );
  }

  /**
   * Whether a person may enter the invoice by hand (ADR 0049): the analysis failed, cannot read the
   * file, or took it for several documents.
   */
  protected readonly enterable = computed(() => {
    if (!this.canEdit() || this.document.discardedAt || this.inDoubt()) {
      return false;
    }
    const state = this.analysisOf(this.document)?.state;
    return (
      state === 'FAILED' ||
      state === 'CANNOT_BE_ANALYSED' ||
      state === 'SEVERAL_DOCUMENTS' ||
      this.document.actionReason === 'SEVERAL_DOCUMENTS'
    );
  });

  /** Why the analysis gave no invoice of a file it could not read; the stops say theirs. */
  protected readonly unread = computed(() => {
    const analysis = this.analysisOf(this.document);
    return !this.document.discardedAt &&
      (analysis?.state === 'FAILED' || analysis?.state === 'CANNOT_BE_ANALYSED')
      ? analysisLine(analysis).text
      : null;
  });

  protected readonly entering = signal(false);
  /** What a person typed, by field. */
  protected readonly entry = signal<Record<string, string>>({});
  private readonly entryTried = signal(false);
  protected readonly entryRepeats = signal(false);
  /** The groups of the entry form that are open: the identity, what is entered first. */
  protected readonly entryOpen = signal<ReadonlySet<string>>(new Set(['identity']));
  protected readonly insetOutline = FOCUS_OUTLINE_INSET;

  protected toggleEntryGroup(key: string): void {
    this.entryOpen.update((open) => {
      const next = new Set(open);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
  }

  /** The fields of the edit form, for an invoice of which nothing is read yet. */
  protected readonly entryGroups = computed(() => {
    const empty: InvoiceDetail = {
      id: '',
      documentId: this.document.id,
      fileName: this.document.fileName,
      arrivedAt: this.document.uploadedAt,
      status: 'ANALYSED',
      averageConfidence: 0,
      averageThreshold: 0,
      minimumThreshold: 0,
      values: [],
      changes: [],
      computed: [],
      accountAssignment: 'NONE',
      accounts: [],
      openDoubts: [],
      missing: [],
      enteredByHand: true,
    };
    return valueGroups(empty, this.locale)
      .filter((group) => group.key !== 'document')
      .map((group) => ({
        key: group.key,
        label: group.label,
        fields: editFields(group, empty)
          // The currency first, chosen once for every amount below it (#527).
          .sort((a, b) => Number(!!b.currency) - Number(!!a.currency))
          .map((field) => ({
            ...field,
            // The euro until another is chosen: no "not on the document" for an invoice typed in.
            options: field.currency
              ? field.options?.filter((option) => option.value)
              : field.options,
            needed: !!ENTRY_NEEDED[field.field],
            // Shown before anything is typed: an empty date field gives no example to follow.
            hint: DATE_FIELDS.has(field.field)
              ? $localize`Digits only, such as 16112026`
              : ENTRY_RATES.test(field.field) && !field.rate
                ? $localize`Such as 19 %`
                : field.amount
                  ? $localize`Such as 1.234,56`
                  : field.currency
                    ? $localize`Applies to every amount of this invoice.`
                    : undefined,
          })),
      }));
  });

  protected entryError(field: string): string | null {
    const needed = ENTRY_NEEDED[field];
    const text = this.entry()[field] ?? '';
    if (needed && this.entryTried() && !text.trim()) {
      return needed();
    }
    // Any rate in percent, a foreign one too (#526): what is none the backend refuses.
    if (this.entryTried() && RATE_FIELD.test(field) && !isRate(text)) {
      return rateError();
    }
    return this.entryTried() && this.amountFields().has(field) && !isAmount(text)
      ? amountError()
      : null;
  }

  /** The amounts of the entry, each a number in the currency chosen once (#527). */
  private readonly amountFields = computed(
    () =>
      new Set(
        this.entryGroups().flatMap((group) =>
          group.fields.filter((field) => field.amount).map((field) => field.field),
        ),
      ),
  );
  /** The currency the amounts are entered in: as chosen, else the euro. */
  protected readonly entryCurrency = computed(() => this.entry()[CURRENCY] || ENTRY_CURRENCY);
  protected readonly currencySign = currencySign;

  protected readonly notOnTheDocument = notOnTheDocument();

  protected readonly dateField = (field: string) => DATE_FIELDS.has(field);
  protected readonly periodStart = periodStart;

  protected typeEntry(field: string, text: string): void {
    this.entry.update((entry) => ({ ...entry, [field]: text }));
  }

  private startEntry(): void {
    this.entering.set(true);
    this.entryTried.set(false);
    this.entryRepeats.set(false);
    this.entryOpen.set(new Set(['identity']));
    this.message.set(null);
    this.focusSelector('[data-field="identity.invoiceNumber"]');
  }

  /** Esc leaves the form only, not the window: the window's own Esc never sees it. */
  protected escapeEntry(event: Event): void {
    event.stopPropagation();
    event.preventDefault();
    this.cancelEntry();
  }

  /** Back to the decisions; what was typed is dropped. */
  protected cancelEntry(): void {
    this.entering.set(false);
    this.entry.set({});
    this.focus('enter-by-hand');
  }

  protected async saveEntry(): Promise<void> {
    if (this.busy()) {
      return;
    }
    const values = Object.fromEntries(
      Object.entries(this.entry())
        .map(([field, text]) => [field, text.trim()])
        .filter(([, text]) => text),
    );
    const missing = [
      ...Object.keys(ENTRY_NEEDED).filter((field) => !values[field]),
      ...Object.keys(values).filter(
        (field) =>
          (RATE_FIELD.test(field) && !isRate(values[field])) ||
          (this.amountFields().has(field) && !isAmount(values[field])),
      ),
    ];
    // Amounts are numbers: the currency shown beside them goes with them, as nothing else says it.
    if (Object.keys(values).some((field) => this.amountFields().has(field))) {
      values[CURRENCY] = this.entryCurrency();
    }
    if (missing.length > 0) {
      this.entryTried.set(true);
      // A needed value in a closed group is opened, so its field and its error are seen.
      this.entryOpen.update(
        (open) => new Set([...open, ...missing.map((field) => field.split('.')[0])]),
      );
      this.focusSelector(
        RATE_FIELD.test(missing[0])
          ? `[data-field="${missing[0]}-own"]`
          : `[data-field="${missing[0]}"]`,
      );
      return;
    }
    this.entryRepeats.set(false);
    await this.act(
      async () => {
        try {
          return await firstValueFrom(
            this.invoices.enterInvoice({ documentId: this.document.id, values }),
          );
        } catch (error) {
          const failure = apiFailure(error);
          if (
            failure.kind === 'rejected' &&
            failure.status === HttpStatusCode.UnprocessableEntity
          ) {
            // The same invoice is there already (ADR 0047): said at the form, which stays to
            // correct what was typed.
            return null;
          }
          throw error;
        }
      },
      (answer) => {
        if (answer === null) {
          this.entryRepeats.set(true);
          this.focus('entry-repeats');
          return;
        }
        this.ref.close({
          notice: $localize`“${this.document.fileName}:fileName:” has its invoice now.`,
          document: { ...this.document, actionReason: null },
        });
      },
    );
  }

  /** Why the analysis stopped the document, if a person may take it as an invoice all the same. */
  private stoppedAs(): 'NOT_AN_INVOICE' | 'REPEATS_INVOICE' | null {
    // The document's own reason first: the analysis the list gave may be older. Only a document
    // read before its analysis ended has none, and then the analysis tells.
    const analysis = this.document.actionReason ? undefined : this.analysisOf(this.document);
    if (repeatsInvoice(this.document, analysis)) {
      return 'REPEATS_INVOICE';
    }
    const reason = this.document.actionReason ?? analysis?.state;
    return reason === 'NOT_AN_INVOICE' ? 'NOT_AN_INVOICE' : null;
  }

  /**
   * Asked first, saying what the analysis took it for: the analysis then goes on as for an invoice,
   * and every later run keeps the decision (ADR 0048).
   */
  protected async takeAsInvoice(): Promise<void> {
    const stoppedAs = this.stoppedAs();
    if (this.busy() || !stoppedAs) {
      return;
    }
    const analysis = this.analysisOf(this.document);
    const repeated = analysis?.number;
    const confirmed = await this.dialogs.confirm({
      tone: 'consequential',
      title: $localize`Take as an invoice?`,
      text:
        stoppedAs === 'REPEATS_INVOICE'
          ? repeated && analysis?.repeatsGone
            ? $localize`The analysis takes this document for the same invoice as ${repeated}:number:, which is in the trash. Take it if it is to be booked instead.`
            : repeated
              ? $localize`The analysis takes this document for the same invoice as ${repeated}:number:. Only take it if it is an invoice of its own, or it is booked twice.`
              : $localize`The analysis takes this document for an invoice the organization has already. Only take it if it is an invoice of its own, or it is booked twice.`
          : $localize`The analysis did not read this document as an invoice. If you take it, it is analysed as one.`,
      note: $localize`The decision holds when the document is analysed again, and the audit log names you.`,
      action: $localize`Take as an invoice`,
    });
    if (!confirmed || this.destroyRef.destroyed) {
      return;
    }
    await this.act(
      () => firstValueFrom(this.analysisApi.takeAsInvoice(this.document.id)),
      () =>
        this.ref.close({
          notice: $localize`“${this.document.fileName}:fileName:” is analysed as an invoice.`,
          document: { ...this.document, actionReason: null },
        }),
    );
  }

  protected keep(): Promise<void> {
    return this.act(
      () => firstValueFrom(this.api.keepDocument(this.document.id)),
      (answer) =>
        this.ref.close({
          notice: $localize`“${this.document.fileName}:fileName:” is now a document of its own.`,
          document: this.now(answer),
        }),
    );
  }

  protected restore(): Promise<void> {
    return this.act(
      () => firstValueFrom(this.api.restoreDocument(this.document.id)),
      (answer) =>
        this.ref.close({
          notice: $localize`“${this.document.fileName}:fileName:” is back in the inbox.`,
          document: this.now(answer),
        }),
    );
  }

  protected async deleteForGood(): Promise<void> {
    if (this.busy()) {
      return;
    }
    const confirmed = await confirmDeletion(
      this.dialogs,
      this.document,
      this.locale,
      this.timezone,
    );
    if (!confirmed || this.destroyRef.destroyed) {
      return;
    }
    await this.act(
      () => firstValueFrom(this.api.deleteDocument(this.document.id)),
      () =>
        this.ref.close({
          notice: $localize`“${this.document.fileName}:fileName:” was deleted for good. The audit log notes that the file existed.`,
          document: null,
        }),
    );
  }

  /** The copy stays in doubt while its original is in the trash (product owner, 2026-11-18). */
  protected discardOriginal(original: DocumentSummary): Promise<void> {
    return this.actOnOriginal(
      original,
      () => firstValueFrom(this.api.discardDocument(original.id)),
      $localize`“${original.fileName}:fileName:” is in the trash. This copy is still a possible duplicate.`,
      true,
    );
  }

  protected restoreOriginal(original: DocumentSummary): Promise<void> {
    return this.actOnOriginal(
      original,
      () => firstValueFrom(this.api.restoreDocument(original.id)),
      $localize`“${original.fileName}:fileName:” is back in the inbox.`,
      false,
    );
  }

  /** Gone for good, the original leaves nothing to compare: the copy is a document of its own then. */
  protected async deleteOriginal(original: DocumentSummary): Promise<void> {
    if (this.busy()) {
      return;
    }
    const confirmed = await confirmDeletion(this.dialogs, original, this.locale, this.timezone);
    if (!confirmed || this.destroyRef.destroyed) {
      return;
    }
    await this.act(
      () => firstValueFrom(this.api.deleteDocument(original.id)),
      () =>
        this.ref.close({
          notice: $localize`“${original.fileName}:fileName:” was deleted for good. “${this.document.fileName}:copy:” is now a document of its own.`,
          document: { ...this.document, state: 'RECEIVED' },
        }),
      original.fileName,
    );
  }

  /** This document as a decision left it: the answer, with the names it lacks kept from before. */
  private now(answer: DocumentResponse): DocumentSummary {
    return { ...this.document, ...answer };
  }

  /**
   * Takes a decision on the original: the window stays, shows the original as it is now and says
   * what happened; the list reloads once the window closes.
   */
  private actOnOriginal(
    original: DocumentSummary,
    call: () => Promise<unknown>,
    done: string,
    discarded: boolean,
  ): Promise<void> {
    return this.act(
      call,
      async () => {
        this.changed.set(true);
        let now: DocumentSummary;
        try {
          now = await firstValueFrom(this.api.getDocument(original.id));
        } catch {
          // The decision stands; the card shows it as it must be now.
          now = { ...original, discardedAt: discarded ? new Date().toISOString() : null };
        }
        if (this.destroyRef.destroyed) {
          return;
        }
        this.original.set(now);
        this.message.set({ text: done, tone: 'success' });
        // Chosen in a menu that is gone now: focus goes to what says what happened.
        this.focus('window-message');
      },
      original.fileName,
    );
  }

  /**
   * Runs a decision; the window cannot be closed meanwhile, or the list would miss the change.
   * `subject` is the name of the document decided on, for when someone else decided first.
   */
  private async act<T>(
    call: () => Promise<T>,
    done: (answer: T) => unknown,
    subject = this.document.fileName,
  ): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.message.set(null);
    try {
      const answer = await call();
      if (!this.destroyRef.destroyed) {
        await done(answer);
      }
    } catch (error) {
      if (this.destroyRef.destroyed) {
        return;
      }
      const failure = apiFailure(error);
      if (
        failure.kind === 'rejected' &&
        (failure.status === HttpStatusCode.Conflict || failure.status === HttpStatusCode.NotFound)
      ) {
        // Decided by someone else meanwhile: the list shows how it is now.
        this.ref.close({
          notice: $localize`“${subject}:fileName:” was changed by someone else meanwhile. The list shows it as it is now.`,
        });
        return;
      }
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden) {
        // Rights come with the list of organizations: loaded again, the window hides what the
        // member may no longer do.
        await this.organizations.selectAny().catch(() => undefined);
        if (!this.destroyRef.destroyed) {
          this.fail($localize`You may no longer do this in this organization.`);
        }
        return;
      }
      this.fail(apiFailureMessage(failure));
    } finally {
      if (!this.destroyRef.destroyed) {
        this.busy.set(false);
      }
    }
  }

  /** Says what failed, with focus on it: the button pressed may be gone with a permission. */
  private fail(text: string): void {
    this.message.set({ text, tone: 'danger' });
    this.focus('window-message');
  }

  /** Once the change is drawn, so focus never falls back to the page behind the window. */
  private focus(id: string): void {
    afterNextRender(() => this.page.getElementById(id)?.focus(), { injector: this.injector });
  }

  private focusSelector(selector: string): void {
    focusOnceDrawn(this.page, selector, this.injector);
  }

  private async loadFile(): Promise<void> {
    try {
      const response = await firstValueFrom(
        this.api.downloadDocument(this.document.id, 'response'),
      );
      if (!this.destroyRef.destroyed) {
        this.response.set(response);
      }
    } catch (error) {
      if (!this.destroyRef.destroyed) {
        const failure = apiFailure(error);
        this.fileFailure.set(
          failure.kind === 'rate-limited'
            ? apiFailureMessage(failure)
            : $localize`The document cannot be shown here. Download the original to open it.`,
        );
      }
    }
  }

  private loadingOriginal = false;

  private async loadOriginal(id: string): Promise<void> {
    this.loadingOriginal = true;
    try {
      const original = await firstValueFrom(this.api.getDocument(id));
      if (!this.destroyRef.destroyed) {
        this.original.set(original);
      }
    } catch {
      // The doubt is then told without naming who uploaded the original, and the comparison shows
      // its pages without offering to open it: the pages are what is compared.
    } finally {
      this.loadingOriginal = false;
    }
  }

  private async loadOriginalFile(id: string): Promise<void> {
    this.loadingOriginalFile = true;
    this.originalFileFailed.set(false);
    try {
      const file = await firstValueFrom(this.api.downloadDocument(id));
      if (!this.destroyRef.destroyed) {
        this.originalFile.set(file);
      }
    } catch {
      if (!this.destroyRef.destroyed) {
        this.originalFileFailed.set(true);
      }
    } finally {
      this.loadingOriginalFile = false;
    }
  }
}
