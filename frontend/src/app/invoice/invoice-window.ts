import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  DATE_PIPE_DEFAULT_OPTIONS,
  DOCUMENT,
  formatDate,
  NgComponentOutlet,
  NgTemplateOutlet,
} from '@angular/common';
import { HttpErrorResponse, HttpResponse, HttpStatusCode } from '@angular/common/http';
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
  linkedSignal,
  LOCALE_ID,
  signal,
  TemplateRef,
  untracked,
  viewChild,
} from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';
import {
  AnalysisService,
  ChartAccount,
  ChartsService,
  DocumentResponse,
  DocumentsService,
  InvoiceDetail,
  InvoicesService,
  InvoiceSummary,
  ProblemDetail,
  SettingsService,
  ValueChange,
} from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { personName } from '../document/document-format';
import { PageToolbar } from '../document/page-toolbar';
import { PageZoom } from '../document/page-zoom';
import { PageMark, PdfPages } from '../document/pdf-pages';
import { saveDownload } from '../download';
import { Organizations } from '../organization/organizations';
import {
  UiAmount,
  UiAmountField,
  ROUND_OVERLAY,
  ROUND_OVERLAY_PANE,
  UiAlert,
  UiButton,
  UiDialogs,
  UiIcon,
  UiDateInput,
  UiFormField,
  UiInput,
  UiMenu,
  UiMenuItem,
  UiMenuSeparator,
  UiMenuTrigger,
  UiSegment,
  UiSegmented,
  UiSelect,
  UiStatus,
  UiToast,
  UiTooltip,
} from '../ui';
import { FOCUS_OUTLINE, FOCUS_OUTLINE_INSET, focusOnceDrawn } from '../ui/focus';
import { calendarDay, kindLabel } from './invoice-format';
import { currencyOf } from './invoice-amounts';
import { nextPosition, POSITION_PARTS, positionTexts } from './invoice-positions';
import { ContinueDialog, ContinueDialogData } from './continue-dialog';
import { PositionDialog, PositionDialogData } from './position-dialog';
import { ChangeReason } from './change-reason';
import { isRate, RateInput, rateError, sameRate } from './rate-input';
import {
  accountAt,
  accountsNeedAction,
  keyLabel,
  RowAccount,
  rowAccount,
  showsAccounts,
} from './position-accounts';
import {
  changeNote,
  changeReason,
  amountError,
  currencySign,
  inCurrency,
  inUnit,
  isUnitNumber,
  EditField,
  editFields,
  isAmount,
  notOnTheDocument,
  unitError,
  unitSign,
  fieldName,
  listed,
  reasonLabel,
  stops,
  ValueGroup,
  valueGroups,
  ValueRow,
  DATE_FIELDS,
  periodStart,
} from './invoice-values';

/**
 * What the window needs to begin with: the invoice and what its head says until it is loaded. A
 * list of invoices gives all of it; the inbox knows only the number and the sender.
 */
export type InvoiceOpening = Pick<InvoiceSummary, 'id' | 'documentId' | 'number' | 'sender'> &
  Partial<Pick<InvoiceSummary, 'status' | 'checked' | 'kind' | 'invoiceDate'>>;

export interface InvoiceWindowData {
  invoice: InvoiceOpening;
}

/**
 * What the window did that its opener must follow: put the invoice in the trash with its document,
 * as the answer gives the document. Closed otherwise, it has no result; `changed` says whether the
 * opener should read the invoice again.
 */
export interface InvoiceWindowResult {
  discarded: DocumentResponse;
}

/**
 * Opens an invoice in its window, from wherever it is listed. Focus goes into the window and comes
 * back to what opened it; Esc and a click outside close it.
 */
export function openInvoiceWindow(
  dialog: Dialog,
  invoice: InvoiceOpening,
): DialogRef<InvoiceWindowResult, InvoiceWindow> {
  return dialog.open<InvoiceWindowResult, InvoiceWindowData, InvoiceWindow>(InvoiceWindow, {
    data: { invoice },
    ariaModal: true,
    ariaLabelledBy: 'invoice-window-title',
    autoFocus: 'first-tabbable',
    restoreFocus: true,
    backdropClass: 'bg-ink/45',
    panelClass: ROUND_OVERLAY_PANE,
    maxWidth: 'none',
  });
}

/** The parts of the right column (design canvas "Rechnung, Beträge, Positionen"). */
type Tab = 'check' | 'values' | 'positions' | 'afa' | 'history';

/** The two sides of the values: the invoice itself, and its amounts with payment and tax. */
type Side = 'invoice' | 'amounts';

const AMOUNT_GROUPS: readonly ValueGroup['key'][] = ['amounts', 'payment', 'tax'];

function sideOf(group: ValueGroup): Side {
  return AMOUNT_GROUPS.includes(group.key) ? 'amounts' : 'invoice';
}

/** The value each card shows large, under its head: what the group is known by. */
const MAIN_VALUE: Partial<Record<ValueGroup['key'], string>> = {
  document: 'kind',
  identity: 'invoiceNumber',
  sender: 'senderName',
  recipient: 'recipientName',
  amounts: 'gross',
  payment: 'due',
  tax: 'case',
};

// An amount or a date says little alone: these main values keep their label beside them.
const LABELLED_MAIN = new Set(['gross', 'due']);

// Values that take a card's whole width: names, addresses and texts, which a half would cut short.
const WIDE = new Set([
  'several',
  'supply',
  'senderStreet',
  'senderPlace',
  'recipientStreet',
  'recipientPlace',
  'iban',
  'reference',
]);

/** A value longer than this takes the card's whole width. */
const HALF_WIDTH = 22;

/**
 * The values column's width in pixels: at least what its five tabs need in one line with their
 * counts in German ("Prüfen ◆ 3 · Angaben ◆ 3 · Positionen 12 · AfA · Verlauf"), by default a little
 * more. In a narrow window neither takes more than half of it, so the document keeps its room and
 * the splitter room to move: the tabs then wrap.
 */
const COLUMN_MIN = 512;
const COLUMN_DEFAULT = 544;
const COLUMN_NARROW_SHARE = 0.5;
/** At most this share of the window, so the document keeps its room. */
const COLUMN_SHARE = 0.6;
/** The problem type of a check refused for a doubt that stops the invoice (#531). */
const OPEN_DOUBTS_PROBLEM = 'urn:rechnum:problem:open-doubts';

/** A part of one of the invoice's rates, with its place: "amounts.rates[1].net". */
const RATE_PART = /^amounts\.rates\[(\d+)]\./;

/**
 * A card of a form: its title, rows of fields side by side, a label of its own where the title says
 * the rest. `short`: its labels mean little alone ("Until"), so a screen reader hears the title too.
 */
interface Section {
  key: string;
  title: () => string;
  rows: [string, (() => string)?][][];
  short?: true;
}

/** A sender's or recipient's form: the name and address, then the tax ids. */
function party(who: 'sender' | 'recipient', taxNumber: boolean): Section[] {
  return [
    {
      key: 'address',
      title: () => $localize`:card of the sender or recipient form:Address`,
      rows: [
        [[`${who}.name`]],
        [[`${who}.street`]],
        [[`${who}.postcode`], [`${who}.city`]],
        [[`${who}.country`]],
      ],
    },
    {
      key: 'tax',
      title: () => $localize`:card of the sender or recipient form:Tax details`,
      rows: [taxNumber ? [[`${who}.vatId`], [`${who}.taxNumber`]] : [[`${who}.vatId`]]],
    },
  ];
}

/**
 * The cards of the identity's and the payment's forms, each a title and rows of fields side by
 * side; a label of its own where the card's title says the rest ("Start" in "Service period").
 */
const SECTIONS: Partial<Record<string, Section[]>> = {
  identity: [
    {
      key: 'invoice',
      title: () => $localize`:card of the identity form:Invoice`,
      rows: [[['identity.invoiceNumber']], [['identity.invoiceDate'], ['identity.deliveryDate']]],
    },
    {
      key: 'supply',
      title: () => $localize`:card of the identity form:Supply`,
      rows: [
        [['supply.description']],
        [
          ['identity.servicePeriodStart', () => $localize`Service period start`],
          ['identity.servicePeriodEnd', () => $localize`Service period end`],
        ],
        [['identity.serviceDateNote']],
      ],
    },
    {
      key: 'references',
      title: () => $localize`:card of the identity form:References`,
      rows: [
        [['identity.customerNumber'], ['identity.orderNumber']],
        [['identity.correctedInvoiceNumber']],
      ],
    },
  ],
  sender: party('sender', true),
  recipient: party('recipient', false),
  payment: [
    {
      key: 'due',
      title: () => $localize`:card of the payment form:Due`,
      rows: [[['payment.dueDate'], ['payment.dueDays', () => $localize`Payment term`]]],
    },
    {
      key: 'discount',
      title: () => $localize`:card of the payment form:Cash discount`,
      short: true,
      rows: [
        [
          ['payment.discountRate', () => $localize`:cash discount|label in its card:Rate`],
          ['payment.discountDate', () => $localize`:cash discount|label in its card:Until`],
          ['payment.discountDays', () => $localize`:cash discount|label in its card:In days`],
        ],
      ],
    },
    {
      key: 'method',
      title: () => $localize`:card of the payment form:Payment method`,
      rows: [[['payment.method'], ['payment.paid']]],
    },
    {
      key: 'bank',
      title: () => $localize`:card of the payment form:Bank details`,
      rows: [[['payment.iban']], [['payment.bic'], ['payment.reference']]],
    },
  ],
};

/** How a row of a card lays out its fields: one, two side by side, or a narrow first of three. */
// Side by side once the form itself is wide enough, not the screen: the form shares the window with
// the pages beside it, and two dates need about 150 px each.
const COLUMNS = [
  '',
  'grid gap-3',
  'grid gap-3 @md:grid-cols-2',
  // A percent, a day and a number of days, each number with its unit beside it.
  // As two side by side: each number keeps room for two or three digits, the day about 180 px.
  'grid gap-3 @md:grid-cols-[7rem_minmax(0,1fr)_7rem]',
];

const POSTCODE_ROW = 'grid gap-3 @md:grid-cols-[8rem_minmax(0,1fr)]';

/** The totals of the amounts' form, two by two (#528). */
const TOTALS = ['amounts.net', 'amounts.tax', 'amounts.gross', 'amounts.payable'];

/** Tailwind's md breakpoint in pixels (48rem), where the template's max-md classes end. */
const MD_WIDTH = 768;

/** The window's share of the screen beside a phone's (its `md:w-[90vw]`). */
const WINDOW_SHARE = 0.9;
/** How far an arrow key moves the splitter. */
const COLUMN_STEP = 32;
/** Where a viewer's choice of the column's width is kept, in their browser only. */
const COLUMN_KEY = 'rechnum.invoice-column-width';

function readColumn(): number | null {
  try {
    const stored = Number(localStorage.getItem(COLUMN_KEY));
    return stored > 0 ? stored : null;
  } catch {
    return null;
  }
}

function writeColumn(width: number): void {
  try {
    localStorage.setItem(COLUMN_KEY, String(width));
  } catch {
    // The width then lasts as long as the window.
  }
}

/** The conflicts a discard answers with, by the detail the backend gives them (DocumentDecisions). */
const DISCARDED = 'Already in the trash';
/** The detail of a run the analysis refuses for a document in the trash (AnalysisRuns). */
const IN_TRASH = 'The document is in the trash';
const INVOICE_CHECKED = 'Its invoice is checked';

function problemDetail(error: HttpErrorResponse): string | undefined {
  const problem = error.error as ProblemDetail | null;
  return typeof problem?.detail === 'string' ? problem.detail : undefined;
}

/** How long the window waits before it asks again while the accounts are being chosen. */
const ASK_AGAIN_MS = 3000;

// What a row says of a value missing under its value: with which part, where it shows a part printed.
function missingText(row: ValueRow): string {
  const missing = row.missing!;
  return row.value === null ? missing.why : `${missing.what} · ${missing.why}`;
}

// A position's number in the list, from its row: "position-2" is the third.
function positionNumber(row: ValueRow): number {
  return Number(row.key.replace('position-', '')) + 1;
}

/**
 * An invoice in a window (#345, design canvas version 121, board "Rechnung"): its document on the
 * left, the values the analysis read on the right, each with how sure the analysis is and why it is
 * to be checked. The document and the values scroll each on their own, so neither pushes the other
 * out of view.
 */
@Component({
  selector: 'app-invoice-window',
  imports: [
    UiAmount,
    UiAmountField,
    NgTemplateOutlet,
    PageToolbar,
    PdfPages,
    ChangeReason,
    RateInput,
    NgComponentOutlet,
    UiAlert,
    UiButton,
    UiDateInput,
    UiFormField,
    UiIcon,
    UiInput,
    UiMenu,
    UiMenuItem,
    UiMenuSeparator,
    UiMenuTrigger,
    UiSegment,
    UiSegmented,
    UiSelect,
    UiStatus,
    UiToast,
    UiTooltip,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // As tall as the screen allows, so the document keeps its height; on a phone one column that
  // scrolls as a whole. In full screen it fills the screen, for the pages (#306).
  host: {
    class: 'relative flex flex-col bg-surface max-md:overflow-y-auto',
    // Room under a focused control for the bar that sticks to the bottom on a phone.
    '[class.max-md:scroll-pb-32]': 'canEdit()',
    // From the dialog or from the pages beside it: Esc leaves the edit, not the window.
    '(keydown.escape)': 'escapeEdit($event)',
    '[class]':
      "pages.full() ? 'h-dvh w-screen' : 'w-[calc(100vw-1.5rem)] md:w-[90vw] max-w-[calc(100vw-1.5rem)] h-[calc(100dvh-1.5rem)] ' + round",
  },
  template: `
    <!-- Not inert while an edit is open: its buttons ask first when something is unsaved, then
         leave the edit and do what was pressed (design canvas "Position bearbeiten"). -->
    <!-- On a phone the edit covers the screen, the head behind it: inert there, as the pages are. -->
    <div
      #headBar
      class="flex items-start gap-2 border-b border-subtle py-3.5 pr-3 pl-5"
      [attr.inert]="overlaid() && phone() ? '' : null"
    >
      <div class="flex min-w-0 flex-1 flex-col gap-1.5">
        <h2
          id="invoice-window-title"
          class="line-clamp-2 font-display text-xl font-extrabold wrap-anywhere"
          [attr.title]="title()"
        >
          {{ title() }}
        </h2>
        <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted">
          <!-- Not known yet when opened from the inbox: shown once the invoice is there. -->
          @if (checked()) {
            <ui-status tone="success" i18n>Checked</ui-status>
          } @else if (status() === 'ACTION_NEEDED') {
            <ui-status tone="attention" i18n>Action needed</ui-status>
          } @else if (status()) {
            <!-- What is next, not where it came from: "Zu prüfen", then "Geprüft" (product owner,
                 2026-11-25). -->
            <ui-status tone="info" i18n>To check</ui-status>
          }
          <!-- Where it came from only when not from the analysis, which reads most invoices. -->
          @if (invoice()?.enteredByHand) {
            <span i18n>Entered by hand</span>
            <span aria-hidden="true">·</span>
          }
          <span class="wrap-anywhere">{{ identity() }}</span>
          <!-- In the head, not in the bar: everyone sees who checked it, and the bar stays as low
               as its two-line buttons let it. On a phone it stands over
               the values instead: a taller head would push the bar at the bottom out of sight. -->
          @if (checkedNote(); as note) {
            <span class="max-md:hidden">· {{ note }}</span>
          }
        </div>
      </div>
      @if (invoice(); as invoice) {
        <!-- The file and what can be done with it as a whole, where the bar under the pages was. -->
        <button
          uiButton="icon"
          type="button"
          id="invoice-menu"
          aria-label="More on the invoice"
          i18n-aria-label
          [uiMenuTrigger]="invoiceMenu"
        >
          <ui-icon name="more" [strokeWidth]="3" />
        </button>
        <ui-menu
          #invoiceMenu="ngMenu"
          edge="end"
          class="w-72"
          [attr.aria-label]="invoice.fileName"
          (itemSelected)="onMenu($event)"
        >
          <!-- Named to a screen reader by the menu itself. -->
          <div
            id="invoice-menu-file"
            class="px-2.5 pt-1.5 pb-2 text-xs text-muted wrap-anywhere"
            aria-hidden="true"
          >
            {{ invoice.fileName }}
          </div>
          <button uiMenuItem type="button" value="download" [disabled]="downloading()">
            <ui-icon name="download" [size]="16" />
            <ng-container i18n>Download the original</ng-container>
          </button>
          <!-- After a setting the accounts depend on changed (#538, design canvas "Konten neu
               zuordnen"): nothing assigns them again by itself. -->
          @if (assignable()) {
            <button uiMenuItem type="button" value="assign" [disabled]="assigning()">
              <ui-icon name="chart" [size]="16" />
              <ng-container i18n>Assign the accounts again</ng-container>
            </button>
          }
          @if (discardable()) {
            <hr uiMenuSeparator />
            <button uiMenuItem type="button" value="discard" class="text-danger!" i18n>
              Put in the trash with its document
            </button>
          }
        </ui-menu>
        <button
          uiButton="icon"
          type="button"
          aria-haspopup="dialog"
          aria-label="What the marks mean"
          i18n-aria-label
          (click)="explain()"
        >
          <ui-icon name="info" />
        </button>
      }
      <button
        uiButton="icon"
        type="button"
        aria-label="Close"
        i18n-aria-label
        id="invoice-window-close"
        (click)="ref.close()"
      >
        <ui-icon name="close" />
      </button>
    </div>

    <!-- There from the start, so a failed download is read out: never hidden, as a live region
         hidden while empty is not followed. Without text it has no border or padding, and so takes
         no room. -->
    <p
      aria-live="polite"
      class="text-sm text-danger-ink"
      [class]="downloadFailure() ? 'border-b border-subtle px-5 py-2' : ''"
    >
      {{ downloadFailure() }}
    </p>

    @if (failure(); as failure) {
      <div class="flex flex-col items-start gap-3 p-5">
        <ui-alert class="self-stretch">{{ failure }}</ui-alert>
        @if (!gone()) {
          <button
            id="invoice-retry"
            uiButton="secondary"
            size="small"
            type="button"
            (click)="retry()"
            i18n
          >
            Try again
          </button>
        }
      </div>
    } @else if (invoice(); as invoice) {
      <div class="flex min-h-0 flex-1 max-md:flex-none max-md:flex-col">
        <section
          aria-label="Document"
          i18n-aria-label
          class="flex min-h-0 min-w-0 flex-[999_1_18rem] flex-col bg-ground max-md:flex-none"
          [attr.inert]="overlaid() && phone() ? '' : null"
        >
          @if (!fileFailure()) {
            <!-- Full screen would take the edit's dialog away with the column: out of reach while one is
                 open; the pages still zoom with + and − and a pinch. -->
            <app-page-toolbar
              [pages]="pages"
              [sticky]="false"
              [attr.inert]="overlaid() ? '' : null"
            />
          }
          <div
            #region
            tabindex="0"
            role="region"
            aria-label="Pages"
            i18n-aria-label
            class="min-h-0 flex-1 overflow-auto p-3 max-md:h-[min(26rem,70dvh)] max-md:flex-none"
            [class]="regionOutline"
            (keydown)="pages.key($event)"
            (wheel)="pages.wheel($event)"
          >
            <div #content class="mx-auto w-full" [class.max-w-240]="pages.zoom() === null">
              @if (file(); as file) {
                <app-pdf-pages
                  [file]="file"
                  [zoom]="pages.zoom()"
                  [marks]="pageMarks()"
                  (unshowable)="unshowable.set(true)"
                  (fitZoom)="pages.fitZoom.set($event)"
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
        </section>

        @if (!pages.full()) {
          <!-- Between the pages and the values: dragged, or moved with the arrows, it gives the
               values more room or the document; on a phone the two stand one under the other. -->
          <div
            id="column-splitter"
            role="separator"
            aria-orientation="vertical"
            tabindex="0"
            aria-label="Resize the values column"
            i18n-aria-label
            aria-controls="invoice-values"
            [attr.aria-valuenow]="column()"
            [attr.aria-valuetext]="columnText()"
            [attr.aria-valuemin]="columnMin()"
            [attr.aria-valuemax]="columnMax()"
            class="group relative hidden w-3 shrink-0 cursor-col-resize touch-none justify-center md:flex"
            [class]="insetOutline"
            [attr.inert]="overlaid() ? '' : null"
            (pointerdown)="startResize($event)"
            (pointermove)="resize($event)"
            (pointerup)="endResize($event)"
            (pointercancel)="endResize($event)"
            (keydown)="resizeKey($event)"
          >
            <span
              aria-hidden="true"
              class="h-full w-px bg-subtle group-hover:w-0.5 group-hover:bg-line-strong"
              [class.w-0.5]="resizing()"
              [class.bg-line-strong]="resizing()"
            ></span>
          </div>
          <aside
            id="invoice-values"
            aria-label="Recognised values"
            i18n-aria-label
            class="relative flex min-h-0 min-w-0 flex-col md:w-(--column) md:shrink-0"
            [style.--column]="column() + 'px'"
          >
            <h3 class="sr-only" i18n>Values</h3>
            <!-- What to check first, then the values, the positions, their depreciation and what people
                 did (design canvas "Rechnung, Beträge, Positionen"). Above the panel, not in it: the
                 panel scrolls under the tabs, so its scrollbar starts below them. On a phone, where
                 the window scrolls as a whole, they stick to its top. The column is wide enough for
                 all five in one line; narrower, as on a phone or zoomed in, they wrap rather than
                 scroll, so none is out of sight. -->
            <div
              role="tablist"
              aria-label="Parts of the invoice"
              i18n-aria-label
              class="relative z-10 flex shrink-0 flex-wrap gap-x-1 border-b border-subtle bg-surface px-3 max-md:sticky max-md:top-0"
              [attr.inert]="overlaid() ? '' : null"
            >
              @for (each of tabs(); track each.key) {
                <button
                  type="button"
                  role="tab"
                  [id]="'tab-' + each.key"
                  [attr.aria-selected]="tab() === each.key"
                  [attr.aria-controls]="tab() === each.key ? 'panel-' + each.key : null"
                  [tabindex]="tab() === each.key ? 0 : -1"
                  class="-mb-px flex h-11 shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-2.5 text-sm font-bold"
                  [class]="insetOutline"
                  [class.border-ink]="tab() === each.key"
                  [class.text-ink]="tab() === each.key"
                  [class.border-transparent]="tab() !== each.key"
                  [class.text-muted]="tab() !== each.key"
                  (click)="selectTab(each.key)"
                  (keydown)="tabKey($event)"
                >
                  {{ each.label }}
                  @if (each.count) {
                    <span class="font-mono text-xs" [class.text-attention-ink]="each.doubts">
                      @if (each.doubts) {
                        <!-- The mark and its colour say doubts to the eye; to a screen reader, the
                             words do, as on the sides and the cards. -->
                        <span aria-hidden="true"
                          ><span class="text-attention-mark">◆</span> {{ each.count }}</span
                        >
                        <span class="sr-only" i18n>{{ each.count }} to check</span>
                      } @else {
                        {{ each.count }}
                      }
                    </span>
                  }
                  @if (each.notes) {
                    <!-- Information apart from what holds the invoice, in a muted grey (ADR 0062). -->
                    <span class="font-mono text-xs text-muted">
                      <span aria-hidden="true">· {{ each.notes }}</span>
                      <span class="sr-only" i18n>{each.notes, plural,
                        =1 {1 note}
                        other {{{ each.notes }} notes}
                      }</span>
                    </span>
                  }
                </button>
              }
            </div>
            <div
              role="tabpanel"
              [id]="'panel-' + tab()"
              [attr.aria-labelledby]="'tab-' + tab()"
              class="@container flex min-h-0 flex-1 flex-col gap-3 p-5 md:overflow-y-auto"
              [attr.inert]="overlaid() ? '' : null"
            >
              <!-- On a phone the head leaves it out: said here, over every tab. -->
              @if (checkedNote(); as note) {
                <p class="text-sm text-muted md:hidden">{{ note }}</p>
              }
              @if (tab() === 'check') {
                @if (continuedNote(); as continued) {
                  <!-- Who let the invoice go on despite its doubts; the doubts keep their marks. -->
                  <div
                    id="continued"
                    class="flex flex-col gap-0.5 rounded-md border border-info-line bg-info-surface px-3 py-2.5 text-sm text-info-ink"
                  >
                    <span class="font-bold">{{ continued.title }}</span>
                    <span>{{ continued.who }}</span>
                    @if (continued.note) {
                      <span class="wrap-anywhere italic">{{ continued.note }}</span>
                    }
                  </div>
                }
                @if (toCheck().length > 0) {
                  <h4
                    id="section-stops"
                    class="font-mono text-xs tracking-wider text-attention-ink uppercase"
                    i18n
                  >
                    Must be cleared · {{ toCheck().length }}
                  </h4>
                  <ul class="flex flex-col gap-2" aria-labelledby="section-stops">
                    @for (item of toCheck(); track item.row.key) {
                      <li>
                        <button
                          type="button"
                          class="flex w-full cursor-pointer flex-col gap-1 rounded-md border border-attention-line bg-attention-surface px-3 py-2.5 text-left hover:border-attention-mark"
                          [class]="buttonOutline"
                          (click)="goTo(item.group, item.row)"
                        >
                          <span
                            class="font-mono text-xs tracking-wider text-attention-ink uppercase"
                          >
                            <span aria-hidden="true" class="text-attention-mark">◆</span>
                            {{ item.group.label }}
                          </span>
                          <span class="text-sm font-bold wrap-anywhere">{{
                            item.row.missing?.label ?? item.row.label
                          }}</span>
                          @if (item.row.missing; as missing) {
                            <!-- A value the law requires: what it is, and what to do (ADR 0062). -->
                            <span class="text-xs font-semibold text-attention-ink">{{
                              missing.what
                            }}</span>
                            <span class="text-xs text-attention-ink">{{ missing.ask }}</span>
                          }
                          @for (doubt of item.row.doubts; track $index) {
                            <span class="text-xs font-semibold text-attention-ink">{{
                              doubt
                            }}</span>
                          }
                        </button>
                      </li>
                    }
                  </ul>
                } @else if (stopped() && !checked()) {
                  <!-- The backend says something stops the invoice that no row shows: never read as
                       nothing (ADR 0062). -->
                  <p
                    class="flex items-start gap-2 rounded-md border border-attention-line bg-attention-surface px-3 py-2.5 text-sm font-semibold text-attention-ink"
                  >
                    <span aria-hidden="true" class="text-attention-mark">◆</span>
                    @if (openFields().length > 0) {
                      <ng-container i18n
                        >Something holds the invoice back that this window cannot show yet:
                        {{ openFields().join(', ') }}.</ng-container
                      >
                    } @else {
                      <ng-container i18n
                        >Something holds the invoice back that this window cannot show
                        yet.</ng-container
                      >
                    }
                  </p>
                } @else {
                  <p
                    class="flex items-start gap-2 rounded-md border border-success-line bg-success-surface px-3 py-2.5 text-sm font-semibold text-success-ink"
                  >
                    <span aria-hidden="true">✓</span>
                    @if (checked()) {
                      <ng-container i18n>The invoice is checked.</ng-container>
                    } @else if (toNote().length > 0 || lowAverage()) {
                      <ng-container i18n>Nothing holds the invoice back.</ng-container>
                    } @else {
                      <ng-container i18n
                        >Nothing open. You can mark the invoice as checked.</ng-container
                      >
                    }
                  </p>
                }
                @if (toNote().length > 0 || lowAverage()) {
                  <h4
                    id="section-notes"
                    class="font-mono text-xs tracking-wider text-muted uppercase"
                    i18n
                  >
                    For information · {{ notesCount() }}
                  </h4>
                  <ul class="flex flex-col gap-2" aria-labelledby="section-notes">
                    @if (lowAverage(); as average) {
                      <li
                        class="flex gap-2.5 rounded-md border border-subtle bg-surface px-3 py-2.5"
                      >
                        <ng-container [ngTemplateOutlet]="noteMark" />
                        <span class="text-xs text-muted">{{ average }}</span>
                      </li>
                    }
                    @for (item of toNote(); track item.row.key) {
                      <li>
                        <button
                          type="button"
                          class="flex w-full cursor-pointer gap-2.5 rounded-md border border-subtle bg-surface px-3 py-2.5 text-left hover:border-line-strong"
                          [class]="buttonOutline"
                          (click)="goTo(item.group, item.row)"
                        >
                          <ng-container [ngTemplateOutlet]="noteMark" />
                          <span class="flex min-w-0 flex-col gap-1">
                            <span class="text-sm font-bold wrap-anywhere"
                              >{{ item.group.label }} · {{ item.row.label }}</span
                            >
                            @if (item.row.unsure && item.row.confidence !== null) {
                              <span class="text-xs text-muted" i18n
                                >Read with only {{ item.row.confidence }} % confidence.</span
                              >
                            }
                            @for (note of item.row.notes; track $index) {
                              <span class="text-xs text-muted">{{ note }}</span>
                            }
                          </span>
                        </button>
                      </li>
                    }
                  </ul>
                }
              } @else if (tab() === 'history') {
                @if (history().length === 0) {
                  <p class="text-sm text-muted" i18n>
                    No person has changed or checked this invoice yet.
                  </p>
                } @else {
                  <ol class="flex flex-col">
                    @for (entry of history(); track $index) {
                      <li
                        class="flex flex-col gap-0.5 border-t border-subtle py-2.5 first:border-t-0"
                      >
                        <span class="text-sm font-semibold wrap-anywhere">{{ entry.what }}</span>
                        <span class="text-xs text-muted">{{ entry.who }}</span>
                      </li>
                    }
                  </ol>
                }
              } @else if (tab() === 'afa') {
                <!-- Empty for now: the depreciation of positions follows in a change of its own. -->
                <div id="afa-empty" class="flex flex-col items-center gap-2 px-4 py-12 text-center">
                  <span
                    class="mb-1 flex size-11 items-center justify-center rounded-md bg-ground text-muted"
                  >
                    <ui-icon name="calendar" [size]="20" />
                  </span>
                  <p class="text-sm font-bold" i18n>Depreciation follows</p>
                  <p class="max-w-64 text-sm text-muted" i18n>
                    The positions written off over several years will show here, with their useful
                    life.
                  </p>
                </div>
              } @else if (tab() === 'positions') {
                @if (positions(); as group) {
                  <!-- One card each, its account at its bottom; a click marks its line on the document
                       and opens what it charges for (design canvas "Rechnung, Beträge, Positionen",
                       Positionen C). -->
                  <div class="flex flex-wrap items-center gap-2">
                    @if (hasAccounts() && positionRows().length > 0) {
                      <ui-segmented
                        label="Positions shown"
                        i18n-label
                        [hideLabel]="true"
                        size="small"
                      >
                        <button
                          id="filter-all"
                          [uiSegment]="filter() === 'all'"
                          (click)="filter.set('all')"
                        >
                          <ng-container
                            i18n="positions shown|All positions, not only those without an account"
                            >All</ng-container
                          >
                          <span class="font-mono tabular-nums">{{ positionRows().length }}</span>
                        </button>
                        <button
                          id="filter-unassigned"
                          [uiSegment]="filter() === 'unassigned'"
                          (click)="filter.set('unassigned')"
                        >
                          <ng-container i18n>Without account</ng-container>
                          <span class="font-mono tabular-nums">{{ unassigned().length }}</span>
                        </button>
                      </ui-segmented>
                    }
                    @if (canEdit() && mayChangePositions()) {
                      <!-- A position the analysis did not read: added in a dialog (design canvas
                           version 177). -->
                      <button
                        uiButton="primary"
                        size="small"
                        type="button"
                        class="ml-auto"
                        id="add-position"
                        aria-label="Add a position"
                        i18n-aria-label
                        (click)="addPosition()"
                      >
                        <ui-icon name="add" [size]="16" />
                        <ng-container i18n="button that adds a position">Position</ng-container>
                      </button>
                    }
                  </div>
                  @if (note(group); as note) {
                    <p class="text-xs text-muted">
                      <span aria-hidden="true" class="font-extrabold text-accent">✎</span>
                      {{ note }}
                    </p>
                  }
                  @switch (invoice.accountAssignment) {
                    @case ('RUNNING') {
                      <p
                        role="status"
                        class="rounded-md bg-info-surface px-3 py-2 text-sm font-semibold text-info-ink"
                        i18n
                      >
                        The accounts are being chosen…
                      </p>
                    }
                    @case ('FAILED') {
                      <p
                        class="rounded-md border border-danger-line bg-danger-surface px-3 py-2 text-sm font-semibold text-danger-ink"
                        i18n
                      >
                        No accounts could be proposed for the positions. Please choose them under
                        Edit.
                      </p>
                    }
                  }
                  @if (positionRows().length === 0) {
                    <p class="text-sm text-muted" i18n>The analysis read no positions.</p>
                  } @else if (shownPositions().length === 0) {
                    <p id="positions-empty" class="text-sm text-muted" i18n>
                      Every position has an account.
                    </p>
                  }
                  <ul class="flex shrink-0 flex-col gap-2.5">
                    @for (row of shownPositions(); track row.key) {
                      <li
                        [id]="'value-' + row.key"
                        class="relative flex flex-col rounded-md bg-surface"
                        [class.ring-1]="held() !== row.key"
                        [class.ring-subtle]="held() !== row.key"
                        [class.ring-2]="held() === row.key"
                        [class.ring-info-mark]="held() === row.key"
                        (mouseenter)="hot.set(row.key)"
                        (mouseleave)="hot.set(null)"
                      >
                        <button
                          type="button"
                          class="flex w-full cursor-pointer flex-col rounded-md px-3.5 pb-3 text-left hover:bg-ground"
                          [class]="insetOutline"
                          [attr.aria-expanded]="held() === row.key"
                          [attr.aria-controls]="'details-' + row.key"
                          [attr.aria-keyshortcuts]="row.places.length > 0 ? 'L' : null"
                          (focus)="hot.set(row.key)"
                          (blur)="hot.set(null)"
                          (click)="hold(row)"
                          (dblclick)="locate(row)"
                          (keydown.l)="locate(row)"
                        >
                          <!-- The card's head; its pencil stands over its right end. -->
                          <span
                            class="-mx-3.5 flex min-h-11 items-center gap-2 border-b border-subtle px-3.5 pr-14 font-mono text-xs tracking-wider text-muted uppercase"
                          >
                            {{ positionTitle(row) }}
                            @if (row.doubts.length > 0) {
                              <span
                                class="text-sm font-extrabold text-attention-mark"
                                aria-hidden="true"
                                >◆</span
                              >
                              <span class="sr-only" i18n>Please check</span>
                            } @else if (row.changed) {
                              <span class="text-sm font-extrabold text-accent" aria-hidden="true"
                                >✎</span
                              >
                              <span class="sr-only" i18n>Changed by hand</span>
                            }
                          </span>
                          <span class="flex items-start justify-between gap-3 pt-2.5">
                            <span class="line-clamp-2 min-w-0 text-sm font-bold wrap-anywhere">{{
                              row.label
                            }}</span>
                            <span
                              class="shrink-0 font-display text-lg leading-tight font-extrabold tabular-nums"
                            >
                              @if (row.value === null) {
                                <span class="font-sans text-sm font-normal text-muted italic" i18n
                                  >no amount</span
                                >
                              } @else {
                                {{ row.value }}
                              }
                            </span>
                          </span>
                          @if (quantityLine(row); as line) {
                            <span class="pt-1 text-xs tabular-nums">{{ line }}</span>
                          }
                        </button>
                        @if (!row.computed && canEdit() && mayChangePositions()) {
                          <button
                            uiButton="icon"
                            size="small"
                            type="button"
                            class="absolute top-0.5 right-1"
                            [attr.aria-label]="positionLabel('edit', row)"
                            [uiTooltip]="positionLabel('edit', row)"
                            (click)="editPosition(row)"
                          >
                            <ui-icon name="edit" [size]="16" />
                          </button>
                        }
                        @if (row.account !== undefined) {
                          <!-- The account at the card's bottom: as it stands, why it waits, or why it
                               needs a look. -->
                          <div
                            [id]="'account-' + row.key"
                            class="mx-3.5 mb-3 flex flex-col gap-0.5 rounded-sm px-2.5 py-1.5 text-xs"
                            [class]="
                              row.accountDoubts?.length
                                ? 'bg-attention-surface font-bold text-attention-ink'
                                : 'bg-ground text-muted'
                            "
                          >
                            @if (row.account?.number) {
                              <span class="font-semibold text-ink">
                                <span class="sr-only" i18n>Account</span>
                                <span class="font-mono font-medium">{{ row.account?.number }}</span>
                                {{ row.account?.name }}
                                @if (row.account?.key; as key) {
                                  <span aria-hidden="true">·</span>
                                  <span class="sr-only" i18n>Booking key</span>
                                  <span class="font-mono font-medium">{{ key }}</span>
                                }
                              </span>
                            }
                            @for (note of row.accountNotes; track $index) {
                              <span class="flex gap-1.5 font-normal text-muted">
                                <span aria-hidden="true">ⓘ</span>
                                {{ note }}
                              </span>
                            }
                            @for (doubt of row.accountDoubts; track $index) {
                              <span class="flex gap-1.5">
                                <span aria-hidden="true" class="text-attention-mark">◆</span>
                                {{ doubt }}
                              </span>
                            } @empty {
                              @if (!row.account?.number) {
                                @switch (invoice.accountAssignment) {
                                  @case ('RUNNING') {
                                    <span i18n>The account is being chosen…</span>
                                  }
                                  @case ('WAITING') {
                                    <span i18n
                                      >Account follows once what holds the invoice is cleared</span
                                    >
                                  }
                                  @default {
                                    <span i18n>No account yet</span>
                                  }
                                }
                              }
                            }
                          </div>
                        }
                        @if (held() === row.key) {
                          @if (row.parts; as parts) {
                            <!-- Each fact in a labelled box, as the account page shows its own
                                     (design canvas version 191). -->
                            <div
                              [id]="'details-' + row.key"
                              class="flex flex-col gap-2.5 border-t border-subtle px-3.5 pt-3 pb-3.5 text-sm"
                            >
                              <dl
                                class="overflow-hidden rounded-md border border-subtle bg-surface"
                              >
                                <div class="flex flex-col gap-0.5 px-2.5 py-2">
                                  <dt
                                    class="font-mono text-xs tracking-wider text-muted uppercase"
                                    i18n
                                  >
                                    Description · Position {{ positionNumber(row) }}
                                  </dt>
                                  <dd class="text-base font-bold wrap-anywhere">
                                    {{ row.label }}
                                  </dd>
                                </div>
                              </dl>
                              @if (row.notes.length > 0) {
                                <div
                                  class="flex gap-2 rounded-md border border-subtle bg-surface px-2.5 py-2 text-sm text-muted"
                                >
                                  <span aria-hidden="true">ⓘ</span>
                                  <ul class="flex flex-col gap-0.5">
                                    @for (note of row.notes; track $index) {
                                      <li>{{ note }}</li>
                                    }
                                  </ul>
                                </div>
                              }
                              @if (row.doubts.length > 0) {
                                <div
                                  class="flex gap-2 rounded-md border border-attention-line bg-attention-surface px-2.5 py-2 text-sm font-semibold text-attention-ink"
                                >
                                  <span aria-hidden="true" class="text-attention-mark">◆</span>
                                  <ul class="flex flex-col gap-0.5">
                                    @for (doubt of row.doubts; track $index) {
                                      <li>{{ doubt }}</li>
                                    }
                                  </ul>
                                </div>
                              }
                              <dl
                                class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-subtle bg-subtle @md:grid-cols-4"
                              >
                                <div class="flex flex-col gap-0.5 bg-surface px-2.5 py-2">
                                  <dt
                                    class="font-mono text-xs tracking-wider text-muted uppercase"
                                    i18n
                                  >
                                    Quantity
                                  </dt>
                                  <dd class="font-semibold tabular-nums wrap-anywhere">
                                    {{ parts.quantity ?? '–' }}
                                  </dd>
                                </div>
                                <div class="flex flex-col gap-0.5 bg-surface px-2.5 py-2">
                                  <dt
                                    class="font-mono text-xs tracking-wider text-muted uppercase"
                                    i18n
                                  >
                                    Unit price
                                  </dt>
                                  <dd class="font-semibold tabular-nums wrap-anywhere">
                                    {{ parts.unitPrice ?? '–' }}
                                  </dd>
                                </div>
                                <div class="flex flex-col gap-0.5 bg-surface px-2.5 py-2">
                                  <dt
                                    class="font-mono text-xs tracking-wider text-muted uppercase"
                                    i18n
                                  >
                                    VAT
                                  </dt>
                                  <dd class="font-semibold tabular-nums wrap-anywhere">
                                    {{ parts.rate ?? '–' }}
                                    @if (parts.discount) {
                                      <span class="block text-xs font-normal text-muted" i18n
                                        >discount {{ parts.discount }}</span
                                      >
                                    }
                                  </dd>
                                </div>
                                <div
                                  class="flex flex-col items-end gap-0.5 bg-surface px-2.5 py-2 text-right"
                                >
                                  <dt class="font-mono text-xs tracking-wider text-muted uppercase">
                                    {{ amountLabel() }}
                                  </dt>
                                  <dd class="text-base font-extrabold tabular-nums wrap-anywhere">
                                    {{ row.value ?? '–' }}
                                  </dd>
                                </div>
                              </dl>
                              @if (parts.computedHow) {
                                <span class="text-xs text-muted">{{ parts.computedHow }}</span>
                              }
                              @if (row.account; as account) {
                                <!-- As many columns as boxes shown: the confidence only of the analysis's account. -->
                                <dl
                                  class="grid gap-px overflow-hidden rounded-md border border-subtle bg-subtle @md:auto-cols-fr @md:grid-flow-col"
                                >
                                  <div class="flex flex-col gap-0.5 bg-surface px-2.5 py-2">
                                    <dt
                                      class="font-mono text-xs tracking-wider text-muted uppercase"
                                      i18n
                                    >
                                      Account
                                    </dt>
                                    <dd class="font-semibold wrap-anywhere">
                                      @if (account.number) {
                                        <span class="font-mono font-medium">{{
                                          account.number
                                        }}</span>
                                        {{ account.name }}
                                      } @else {
                                        <span class="font-normal text-muted italic" i18n
                                          >none yet</span
                                        >
                                      }
                                    </dd>
                                  </div>
                                  <div class="flex flex-col gap-0.5 bg-surface px-2.5 py-2">
                                    <dt
                                      class="font-mono text-xs tracking-wider text-muted uppercase"
                                      i18n
                                    >
                                      Booking key
                                    </dt>
                                    <dd class="font-semibold wrap-anywhere">
                                      {{ keyText(account) }}
                                    </dd>
                                  </div>
                                  <!-- A person's account needs no line saying so: the log names who chose it. -->
                                  @if (account.confidence !== null) {
                                    <div class="flex flex-col gap-0.5 bg-surface px-2.5 py-2">
                                      <dt
                                        class="font-mono text-xs tracking-wider text-muted uppercase"
                                        i18n
                                      >
                                        Confidence
                                      </dt>
                                      <dd class="font-semibold tabular-nums">
                                        {{ account.confidence }} %
                                        <span
                                          aria-hidden="true"
                                          class="mt-1 block h-1.5 overflow-hidden rounded-full bg-subtle"
                                        >
                                          <span
                                            class="block h-full rounded-full"
                                            [class.bg-attention-mark]="
                                              account.confidence < (invoice.minimumThreshold ?? 0)
                                            "
                                            [class.bg-success-mark]="
                                              account.confidence >= (invoice.minimumThreshold ?? 0)
                                            "
                                            [style.width.%]="account.confidence"
                                          ></span>
                                        </span>
                                      </dd>
                                    </div>
                                  }
                                </dl>
                              } @else if (
                                row.account === null && invoice.accountAssignment === 'RUNNING'
                              ) {
                                <span class="text-muted" i18n>The account is being chosen…</span>
                              }
                              <div class="flex flex-wrap items-center gap-2">
                                @if (row.account?.description || row.account?.candidates?.length) {
                                  <button
                                    uiButton="text"
                                    size="small"
                                    type="button"
                                    [attr.aria-expanded]="why() === row.key"
                                    [attr.aria-controls]="'why-' + row.key"
                                    (click)="toggleWhy(row)"
                                  >
                                    <ng-container i18n>Why?</ng-container>
                                    <ui-icon
                                      name="expand"
                                      [size]="12"
                                      class="transition-transform motion-reduce:transition-none"
                                      [class.rotate-180]="why() === row.key"
                                    />
                                  </button>
                                }
                                <!-- Edited from the pencil in the card's head, which is always there. -->
                                @if (!row.computed && canEdit() && mayChangePositions()) {
                                  <button
                                    uiButton="danger-secondary"
                                    size="small"
                                    type="button"
                                    class="ml-auto"
                                    [attr.aria-label]="positionLabel('remove', row)"
                                    (click)="removePosition(row)"
                                    i18n
                                  >
                                    Remove
                                  </button>
                                }
                              </div>
                              @if (why() === row.key && row.account; as account) {
                                <!-- What the model thought, as it said it: bound as text, never as markup. -->
                                <div
                                  [id]="'why-' + row.key"
                                  class="flex flex-col overflow-hidden rounded-md border border-subtle bg-surface"
                                >
                                  @if (account.description) {
                                    <div class="flex flex-col gap-1 px-3 py-2.5">
                                      <h5
                                        class="font-mono text-xs tracking-wider text-muted uppercase"
                                        i18n
                                      >
                                        What is it?
                                      </h5>
                                      <p class="max-w-prose leading-relaxed wrap-anywhere">
                                        {{ account.description }}
                                      </p>
                                    </div>
                                  }
                                  @if (account.reason) {
                                    <div
                                      class="flex flex-col gap-1 border-t border-subtle px-3 py-2.5 first:border-t-0"
                                    >
                                      <h5
                                        class="font-mono text-xs tracking-wider text-muted uppercase"
                                        i18n
                                      >
                                        Reason
                                      </h5>
                                      <p class="max-w-prose leading-relaxed wrap-anywhere">
                                        {{ account.reason }}
                                      </p>
                                    </div>
                                  }
                                  @if (account.candidates.length > 0) {
                                    <div
                                      class="flex flex-col gap-1 border-t border-subtle px-3 py-2.5 first:border-t-0"
                                    >
                                      <h5
                                        class="font-mono text-xs tracking-wider text-muted uppercase"
                                        i18n
                                      >
                                        Accounts considered ·
                                        {{ account.candidates.length }}
                                      </h5>
                                      <ol class="flex flex-col">
                                        @for (
                                          candidate of account.candidates;
                                          track candidate.number
                                        ) {
                                          <li
                                            class="flex items-center gap-2.5 rounded-sm px-2 py-1.5"
                                            [class.bg-info-surface]="candidate.chosen"
                                          >
                                            <span class="w-10 shrink-0 font-mono font-medium">{{
                                              candidate.number
                                            }}</span>
                                            <span
                                              class="flex min-w-0 flex-1 flex-col font-semibold"
                                            >
                                              <span class="wrap-anywhere">{{
                                                candidate.name ?? ''
                                              }}</span>
                                              @if (candidate.earlier) {
                                                <span class="text-xs font-semibold text-muted">{{
                                                  earlierNote()
                                                }}</span>
                                              }
                                              @if (candidate.chosen) {
                                                <span
                                                  class="text-xs font-extrabold text-accent"
                                                  i18n
                                                  >Chosen</span
                                                >
                                              }
                                            </span>
                                            <span
                                              aria-hidden="true"
                                              class="h-1.5 w-14 shrink-0 overflow-hidden rounded-full"
                                              [class.bg-subtle]="candidate.similarity !== null"
                                            >
                                              @if (candidate.similarity !== null) {
                                                <span
                                                  class="block h-full rounded-full"
                                                  [class.bg-accent]="candidate.chosen"
                                                  [class.bg-line-strong]="!candidate.chosen"
                                                  [style.width.%]="candidate.similarity"
                                                ></span>
                                              }
                                            </span>
                                            <span
                                              class="w-12 shrink-0 text-right font-mono text-xs text-muted tabular-nums"
                                            >
                                              @if (candidate.similarity !== null) {
                                                <span class="sr-only" i18n>similarity</span>
                                                {{ candidate.similarity }} %
                                              }
                                            </span>
                                          </li>
                                        }
                                      </ol>
                                    </div>
                                  }
                                </div>
                              }
                            </div>
                          }
                        }
                      </li>
                    }
                  </ul>
                  @if (filter() === 'all' && positionsSum(); as row) {
                    <!-- Their sum closes the list, with what its check against the amounts found. -->
                    <div
                      [id]="'value-' + row.key"
                      class="flex flex-col rounded-sm"
                      [class.bg-attention-surface]="row.doubts.length > 0"
                      (mouseenter)="hot.set(row.key)"
                      (mouseleave)="hot.set(null)"
                    >
                      <button
                        type="button"
                        class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-sm px-1.5 py-2 text-left text-sm hover:bg-subtle"
                        [class]="insetOutline"
                        [class.bg-info-surface]="held() === row.key"
                        [attr.aria-expanded]="held() === row.key"
                        [attr.aria-controls]="'details-' + row.key"
                        [attr.aria-keyshortcuts]="row.places.length > 0 ? 'L' : null"
                        (focus)="hot.set(row.key)"
                        (blur)="hot.set(null)"
                        (click)="hold(row)"
                        (dblclick)="locate(row)"
                        (keydown.l)="locate(row)"
                      >
                        <span class="text-muted">{{ sumLabel() }}</span>
                        <span class="flex items-center gap-1.5 font-bold tabular-nums">
                          {{ row.value }}
                          @if (row.doubts.length > 0) {
                            <span class="font-extrabold text-attention-mark" aria-hidden="true"
                              >◆</span
                            >
                            <span class="sr-only" i18n>Please check</span>
                          } @else {
                            <span class="font-extrabold text-muted" aria-hidden="true">=</span>
                          }
                        </span>
                      </button>
                      @if (held() === row.key) {
                        <div
                          [id]="'details-' + row.key"
                          class="flex flex-col gap-1.5 px-1.5 pb-2 text-sm"
                        >
                          @if (row.derived) {
                            <span class="text-muted">{{ row.derived }}</span>
                          }
                          @for (doubt of row.doubts; track $index) {
                            <span class="text-xs font-semibold text-attention-ink">{{
                              doubt
                            }}</span>
                          }
                        </div>
                      }
                    </div>
                  }
                }
              } @else {
                <!-- The invoice on one side, its amounts on the other, each group a card (design
                     canvas "Rechnung, Beträge, Positionen"). -->
                <ui-segmented label="Values shown" i18n-label [hideLabel]="true" size="small">
                  @for (each of sides(); track each.key) {
                    <button
                      [id]="'side-' + each.key"
                      [uiSegment]="side() === each.key"
                      (click)="pickSide(each.key)"
                    >
                      {{ each.label }}
                      @if (each.doubts > 0) {
                        <span class="font-mono" [class.text-attention-ink]="side() !== each.key">
                          <span aria-hidden="true" [class.text-attention-mark]="side() !== each.key"
                            >◆ {{ each.doubts }}</span
                          >
                          <span class="sr-only" i18n>{{ each.doubts }} to check</span>
                        </span>
                      }
                    </button>
                  }
                </ui-segmented>
                @for (card of cards(); track card.group.key) {
                  <section
                    class="flex shrink-0 flex-col rounded-md bg-surface px-3.5 pb-3"
                    [class.ring-1]="card.group.doubts === 0"
                    [class.ring-subtle]="card.group.doubts === 0"
                    [class.ring-2]="card.group.doubts > 0"
                    [class.ring-attention-line]="card.group.doubts > 0"
                    [attr.aria-labelledby]="'head-' + card.group.key"
                  >
                    <div
                      class="-mx-3.5 flex min-h-11 items-center gap-2 border-b border-subtle pr-1 pl-3.5"
                      (mouseenter)="hot.set('group:' + card.group.key)"
                      (mouseleave)="hot.set(null)"
                    >
                      <!-- Focus waits here once the edit button goes, with the right to edit. -->
                      <h4
                        [id]="'head-' + card.group.key"
                        tabindex="-1"
                        class="flex-1 rounded-sm font-mono text-xs tracking-wider text-muted uppercase"
                        [class]="buttonOutline"
                      >
                        {{ card.group.label }}
                        @if (card.group.doubts > 0) {
                          <!-- The number in the ink of the tone: the mark's orange is for shapes, not small text. -->
                          <span
                            class="font-sans font-extrabold tracking-normal text-attention-ink normal-case"
                          >
                            <span aria-hidden="true"
                              ><span class="text-attention-mark">◆</span>
                              {{ card.group.doubts }}</span
                            >
                            <span class="sr-only" i18n>{{ card.group.doubts }} to check</span>
                          </span>
                        }
                      </h4>
                      @if (
                        canEdit() &&
                        card.group.key !== 'document' &&
                        !overlaid() &&
                        !checked() &&
                        !checking()
                      ) {
                        <button
                          uiButton="icon"
                          size="small"
                          type="button"
                          [id]="'edit-' + card.group.key"
                          [attr.aria-label]="editLabel(card.group)"
                          [uiTooltip]="editLabel(card.group)"
                          (focus)="hot.set('group:' + card.group.key)"
                          (blur)="hot.set(null)"
                          (click)="startEdit(card.group)"
                        >
                          <ui-icon name="edit" [size]="16" />
                        </button>
                      }
                    </div>
                    @if (note(card.group); as note) {
                      <p class="pt-2 text-xs text-muted">
                        <span aria-hidden="true" class="font-extrabold text-accent">✎</span>
                        {{ note }}
                      </p>
                    }
                    @if (card.main; as main) {
                      <div class="pt-2">
                        <ng-container
                          [ngTemplateOutlet]="valueRow"
                          [ngTemplateOutletContext]="{ $implicit: main, card, main: true }"
                        />
                      </div>
                    }
                    @if (card.rest.length > 0) {
                      <div class="grid grid-cols-2 gap-x-2 gap-y-0.5 pt-1.5">
                        @for (row of card.rest; track row.key) {
                          <ng-container
                            [ngTemplateOutlet]="valueRow"
                            [ngTemplateOutletContext]="{ $implicit: row, card, main: false }"
                          />
                        }
                      </div>
                    }
                    @if (card.strip.length > 0) {
                      <div
                        [id]="'doubts-' + card.group.key"
                        class="mt-2 flex gap-2 rounded-sm bg-attention-surface px-2.5 py-1.5 text-xs font-bold text-attention-ink"
                      >
                        <span aria-hidden="true" class="text-attention-mark">◆</span>
                        <ul class="flex flex-col gap-0.5">
                          @for (doubt of card.strip; track $index) {
                            <li>{{ doubt }}</li>
                          }
                        </ul>
                      </div>
                    }
                  </section>
                }
              }
            </div>
            @if (canEdit()) {
              <!-- The invoice's decision (#349, design canvas version 114): a checked invoice is
                   read-only, and its document stays, until the check is taken back (ADR 0046). -->
              <div
                role="group"
                aria-label="Check"
                i18n-aria-label
                [attr.inert]="overlaid() ? '' : null"
                class="z-10 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-subtle bg-surface px-5 py-2.5 max-md:shadow-card max-md:[@media(min-height:32rem)]:sticky max-md:[@media(min-height:32rem)]:bottom-0"
              >
                <!-- Two buttons on the right, each with a word above its action (#532, design
                     canvas "Prüfleiste und Beträge", version "v5 Vereinbart"); what holds the check
                     is said in full to a screen reader with its button. On a phone they stand one
                     above the other, as wide as the bar. -->
                @if (!checked() && checkBlock(); as block) {
                  <p id="check-block" class="sr-only">{{ block }}</p>
                }
                @if (continuable()) {
                  <!-- Lets the accounts be sought while doubts no correction clears stay open (ADR
                       0061): what follows is their analysis, not the check. -->
                  <button
                    id="continue"
                    uiButton="secondary"
                    size="stacked"
                    type="button"
                    class="ml-auto max-md:w-full"
                    aria-haspopup="dialog"
                    (click)="continueAnyway()"
                  >
                    <span class="flex items-center gap-1 text-xs font-bold text-attention-ink">
                      <span aria-hidden="true" class="text-attention-mark">◆</span>
                      <ng-container i18n>{openDoubts(), plural,
                        =1 {1 doubt}
                        other {{{ openDoubts() }} doubts}
                      }</ng-container>
                    </span>
                    <span i18n>Analyse anyway</span>
                  </button>
                }
                <button
                  id="check"
                  uiButton="primary"
                  size="stacked"
                  type="button"
                  class="max-md:w-full"
                  [class.ml-auto]="!continuable()"
                  [attr.aria-disabled]="checking() || (!checked() && !!checkBlock()) || null"
                  [attr.aria-describedby]="!checked() && checkBlock() ? 'check-block' : null"
                  (click)="toggleCheck()"
                >
                  @let line = checkLine();
                  <!-- A word for the eye: a screen reader hears the reason in full as the
                       button's description, so the name stays the action. -->
                  <span
                    data-check-line
                    aria-hidden="true"
                    class="flex items-center gap-1 text-xs font-bold"
                    [class.text-attention-ink]="line.tone === 'attention'"
                  >
                    @if (line.tone === 'busy') {
                      <span
                        aria-hidden="true"
                        class="size-3 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin"
                      ></span>
                    } @else {
                      <span [class.text-attention-mark]="line.tone === 'attention'">{{
                        line.tone === 'attention' ? '◆' : '✓'
                      }}</span>
                    }
                    {{ line.text }}
                  </span>
                  @if (checked()) {
                    <span i18n>Take back the check</span>
                  } @else {
                    <span i18n>Mark as checked</span>
                  }
                </button>
                <p
                  aria-live="assertive"
                  class="basis-full text-sm font-semibold text-danger-ink empty:hidden"
                >
                  {{ checkFailure() }}
                </p>
              </div>
            }
            @if (editedGroup(); as group) {
              <!-- In the column's place, the document beside it to compare with (#507, design canvas
                   "Bearbeiten im Dialog", version "v2 Vereinbart: B"): the rest of the column, the
                   window's head and the splitter are inert, the pages are not, so they can still be
                   paged and zoomed. On a phone it covers the screen, the pages inert too, as no
                   place is shown there. -->
              <div
                id="edit-dialog"
                role="dialog"
                aria-labelledby="edit-title"
                aria-describedby="edit-hint"
                [attr.aria-modal]="phone() || null"
                [class]="editPanel"
              >
                <div class="flex shrink-0 items-start gap-3 border-b border-line py-3 pr-3 pl-5">
                  <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                    <h3 id="edit-title" class="font-display text-xl font-extrabold wrap-anywhere">
                      {{ editLabel(group) }}
                    </h3>
                    <p id="edit-hint" class="text-sm text-muted">{{ editHint }}</p>
                  </div>
                  <!-- No close button of its own: "Cancel" below and Esc close it. In its place, the
                       numbers on the page and at the fields, all off or on at once. -->
                  @if (badges().size > 0 && !phone()) {
                    <button
                      id="toggle-numbers"
                      uiButton="secondary"
                      size="small"
                      type="button"
                      class="shrink-0"
                      (click)="toggleNumbers()"
                    >
                      @if (numbersShown()) {
                        <ng-container i18n>Hide numbers</ng-container>
                      } @else {
                        <ng-container i18n>Show numbers</ng-container>
                      }
                    </button>
                  }
                </div>
                <form
                  [id]="'group-' + group.key"
                  class="@container relative flex flex-1 flex-col gap-4 px-5 py-4 [@media(min-height:32rem)]:min-h-0 [@media(min-height:32rem)]:overflow-y-auto"
                  novalidate
                  (submit)="$event.preventDefault(); save()"
                >
                  <!-- An alert is read out as it comes; fail() empties it first, so the same one again is too. -->
                  @if (saveFailure(); as failure) {
                    <ui-alert>{{ failure }}</ui-alert>
                  }
                  <!-- One field of the form: its control and the number of its place on the page. -->
                  <ng-template #editField let-field let-label="label" let-context="context">
                    <!-- Room on the label's line for the number at its end, in a narrow column too. -->
                    <div
                      class="relative"
                      [class.[&>ui-form-field>div:first-child]:pr-8]="
                        !phone() && badges().has(field.field)
                      "
                    >
                      <ui-form-field
                        [label]="label ?? field.label"
                        [error]="rateErrors()[field.field]"
                        [hint]="fieldHint(field)"
                        [heard]="heardWith(field, label ?? field.label, context)"
                      >
                        @if (field.rate) {
                          <app-rate-input
                            [field]="field.field"
                            [value]="draft()[field.field] ?? field.text"
                            [none]="''"
                            (changed)="type(field.field, $event)"
                            (focused)="editFocus.set($event ? field.field : null)"
                          />
                        } @else if (field.options) {
                          <select
                            uiSelect
                            [attr.data-field]="field.field"
                            (change)="type(field.field, $any($event.target).value)"
                            (focus)="editFocus.set(field.field)"
                            (blur)="editFocus.set(null)"
                          >
                            @for (option of field.options; track option.value) {
                              <option
                                [value]="option.value"
                                [selected]="(draft()[field.field] ?? field.text) === option.value"
                              >
                                {{ option.label }}
                              </option>
                            }
                          </select>
                        } @else if (field.amount || field.unit) {
                          <!-- A number, the invoice's currency beside it (#527), as the analysis
                               normalises what it reads; days and percents with theirs. -->
                          <ui-amount
                            [unit]="
                              field.unit ? unitSign(field.unit) : currencySign(editCurrency())
                            "
                          >
                            <input
                              uiInput
                              uiAmount
                              [attr.data-field]="field.field"
                              [value]="draft()[field.field] ?? field.text"
                              (input)="type(field.field, $any($event.target).value)"
                              (focus)="editFocus.set(field.field)"
                              (blur)="editFocus.set(null)"
                            />
                          </ui-amount>
                        } @else if (dateField(field.field)) {
                          <!-- Digits typed or a day picked (#419), as when an invoice is entered by hand. -->
                          <ui-date-input
                            [label]="label ?? field.label"
                            [marked]="invoice.arrivedAt"
                            markedLabel="The document arrived"
                            i18n-markedLabel
                            [from]="periodStart(field.field, editTexts())"
                          >
                            <input
                              uiInput
                              [attr.data-field]="field.field"
                              [value]="draft()[field.field] ?? field.text"
                              (input)="type(field.field, $any($event.target).value)"
                              (focus)="editFocus.set(field.field)"
                              (blur)="editFocus.set(null)"
                            />
                          </ui-date-input>
                        } @else {
                          <input
                            uiInput
                            [attr.data-field]="field.field"
                            maxlength="500"
                            [value]="draft()[field.field] ?? field.text"
                            (input)="type(field.field, $any($event.target).value)"
                            (focus)="editFocus.set(field.field)"
                            (blur)="editFocus.set(null)"
                          />
                        }
                      </ui-form-field>
                      <!-- At the field's top right, on its label's line: the number turns its twin on the
                                 page off and on, where the page is crowded. -->
                      @if (!phone() && badges().get(field.field); as number) {
                        <button
                          type="button"
                          class="absolute top-0 right-0 flex size-6 cursor-pointer items-center justify-center rounded-full border-2 border-attention-mark text-xs font-extrabold"
                          [class]="buttonOutline"
                          [class.bg-attention-mark]="!tagsHidden().has(field.field)"
                          [class.text-white]="!tagsHidden().has(field.field)"
                          [class.text-attention-ink]="tagsHidden().has(field.field)"
                          [attr.aria-pressed]="!tagsHidden().has(field.field)"
                          [attr.aria-label]="tagLabel(number, field.label)"
                          (click)="toggleTag(field.field)"
                        >
                          {{ number }}
                        </button>
                      }
                    </div>
                  </ng-template>
                  @if (editSections(); as layout) {
                    <!-- Each part a card, fields that belong together side by side (design canvas
                         "Kennung und Zahlung gruppiert"). -->
                    @for (section of layout.sections; track section.key) {
                      <div
                        role="group"
                        class="flex flex-col gap-3 rounded-lg border border-line p-3"
                        [attr.aria-labelledby]="'card-' + section.key"
                      >
                        <h4
                          [id]="'card-' + section.key"
                          class="flex min-h-7 items-center text-sm font-extrabold"
                        >
                          {{ section.title }}
                        </h4>
                        @for (row of section.rows; track $index) {
                          <div [class]="row.columns">
                            @for (part of row.parts; track part.field.field) {
                              <ng-container
                                [ngTemplateOutlet]="editField"
                                [ngTemplateOutletContext]="{
                                  $implicit: part.field,
                                  label: part.label,
                                  context: part.context,
                                }"
                              />
                            }
                          </div>
                        }
                      </div>
                    }
                    @for (field of layout.rest; track field.field) {
                      <ng-container
                        [ngTemplateOutlet]="editField"
                        [ngTemplateOutletContext]="{ $implicit: field }"
                      />
                    }
                  } @else if (amountLayout(); as layout) {
                    <!-- The invoice's rates as groups, then its totals (#528, design canvas "Prüfleiste
                         und Beträge", version "v7 Vereinbart"): only the rates it has, more added. -->
                    <!-- First: what every amount below is in (#527). -->
                    @if (layout.currency; as currency) {
                      <div
                        role="group"
                        class="flex flex-col gap-3 rounded-lg border border-line p-3"
                        aria-labelledby="card-currency"
                      >
                        <h4
                          id="card-currency"
                          class="flex min-h-7 items-center text-sm font-extrabold"
                          i18n
                        >
                          Currency
                        </h4>
                        <ng-container
                          [ngTemplateOutlet]="editField"
                          [ngTemplateOutletContext]="{ $implicit: currency }"
                        />
                      </div>
                    }
                    @for (rate of layout.rates; track rate.index) {
                      <div
                        role="group"
                        class="flex flex-col gap-3 rounded-lg border border-line p-3"
                        [attr.aria-labelledby]="'rate-group-' + rate.index"
                      >
                        <div class="flex min-h-7 items-center gap-2">
                          <h4
                            [id]="'rate-group-' + rate.index"
                            class="flex-1 text-sm font-extrabold"
                          >
                            {{ rateHeading(rate.index) }}
                          </h4>
                          @if (layout.rates.length > 1) {
                            <button
                              uiButton="icon"
                              size="small"
                              type="button"
                              [attr.data-remove-rate]="rate.index"
                              [attr.aria-label]="removeRateLabel(rate.index)"
                              (click)="removeRate(rate.index)"
                            >
                              <ui-icon name="close" [size]="16" />
                            </button>
                          }
                        </div>
                        <div class="grid gap-3 @md:grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,1fr)]">
                          @for (part of rate.parts; track part.field.field) {
                            <ng-container
                              [ngTemplateOutlet]="editField"
                              [ngTemplateOutletContext]="{
                                $implicit: part.field,
                                label: part.label,
                              }"
                            />
                          }
                        </div>
                      </div>
                    }
                    @if (layout.canAdd) {
                      <button id="add-rate" uiButton="add" type="button" (click)="addRate()" i18n>
                        + Add a VAT rate
                      </button>
                    }
                    <div
                      role="group"
                      class="flex flex-col gap-3 rounded-lg border border-line p-3"
                      aria-labelledby="card-totals"
                    >
                      <h4
                        id="card-totals"
                        class="flex min-h-7 items-center text-sm font-extrabold"
                        i18n
                      >
                        Totals
                      </h4>
                      <div class="grid gap-3 @md:grid-cols-2">
                        @for (field of layout.totals; track field.field) {
                          <ng-container
                            [ngTemplateOutlet]="editField"
                            [ngTemplateOutletContext]="{ $implicit: field }"
                          />
                        }
                      </div>
                    </div>
                    @for (field of layout.rest; track field.field) {
                      <ng-container
                        [ngTemplateOutlet]="editField"
                        [ngTemplateOutletContext]="{ $implicit: field }"
                      />
                    }
                  } @else {
                    @for (field of fieldsInEdit(); track field.field) {
                      <ng-container
                        [ngTemplateOutlet]="editField"
                        [ngTemplateOutletContext]="{ $implicit: field }"
                      />
                    }
                  }
                </form>
                <!-- Why, fixed beside the buttons as the form scrolls (design canvas "Position
                     bearbeiten"). -->
                <div
                  class="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-subtle bg-surface px-5 py-3"
                >
                  <app-change-reason
                    [(reason)]="reason"
                    [(words)]="reasonWords"
                    [error]="reasonError()"
                    (reasonChange)="reasonError.set(null)"
                  />
                  <div class="ml-auto flex gap-2">
                    <button uiButton="secondary" type="button" (click)="cancelEdit()" i18n>
                      Cancel
                    </button>
                    <button
                      uiButton="primary"
                      type="submit"
                      [attr.form]="'group-' + group.key"
                      [attr.aria-disabled]="saving() || null"
                      i18n
                    >
                      Save
                    </button>
                  </div>
                </div>
              </div>
            }
            @if (position(); as open) {
              <!-- A position's dialog in the same place as a group's, so every edit looks alike. -->
              <div
                id="position-panel"
                role="dialog"
                aria-labelledby="position-dialog-title"
                [attr.aria-modal]="phone() || null"
                [class]="editPanel"
              >
                <ng-container *ngComponentOutlet="positionDialog; injector: open.injector" />
              </div>
            }
          </aside>
        }
      </div>
    } @else {
      <!-- A live region reads its content, not its name: the words are in it. -->
      <div role="status" class="flex flex-col gap-3.5 p-5">
        <span class="sr-only" i18n>Loading the invoice</span>
        <span class="h-6 w-1/2 rounded-full bg-subtle" aria-hidden="true"></span>
        <span class="h-3 w-1/3 rounded-full bg-subtle" aria-hidden="true"></span>
        <div class="flex flex-wrap gap-5" aria-hidden="true">
          <span class="h-96 flex-[1_1_20rem] rounded-lg bg-ground"></span>
          <span class="h-96 flex-[1_1_20rem] rounded-lg bg-ground"></span>
        </div>
      </div>
    }

    <!-- Says why a value has no place to show (#347). -->
    <ui-toast />
    <!-- The mark itself is a picture: a jump that found its place is said in words. -->
    <p role="status" class="sr-only">{{ located() }}</p>

    <ng-template #valueRow let-row let-card="card" let-main="main">
      <!-- Label over value, so the value has its card's width; how sure only where it is too
           little, and a person's change as a tag (design 5A). A click, Enter or a tap keeps its
           place marked; a double click, or L, goes there. -->
      <div
        class="flex flex-col rounded-sm"
        [class.col-span-2]="!main && wide(row)"
        [class.bg-attention-surface]="stops(row)"
      >
        <button
          type="button"
          [id]="'value-' + row.key"
          class="flex w-full cursor-pointer items-start gap-2 rounded-sm px-1.5 py-1.5 text-left hover:bg-subtle"
          [class]="insetOutline"
          [class.!px-3]="stops(row) || held() === row.key"
          [class.!py-2]="stops(row)"
          [class.shadow-[inset_3px_0_0_var(--color-attention-mark)]]="
            stops(row) && held() !== row.key
          "
          [class.shadow-[inset_4px_0_0_var(--color-info-mark)]]="held() === row.key"
          [class.bg-info-surface]="held() === row.key"
          [attr.aria-pressed]="held() === row.key"
          [attr.aria-describedby]="describedBy(row, card.strip.length > 0)"
          [attr.aria-keyshortcuts]="row.places.length > 0 ? 'L' : null"
          (mouseenter)="hot.set(row.key)"
          (mouseleave)="hot.set(null)"
          (focus)="hot.set(row.key)"
          (blur)="hot.set(null)"
          (click)="hold(row)"
          (keydown.l)="locate(row)"
          (dblclick)="locate(row)"
        >
          <!-- The group's main value large; an amount or a date with its label beside it, as it says
               little alone. -->
          <span
            class="flex min-w-0 flex-1"
            [class]="
              main && labelledMain(row)
                ? 'items-baseline justify-between gap-3'
                : 'flex-col gap-0.5'
            "
          >
            <span class="text-xs text-muted" [class.sr-only]="main && !labelledMain(row)">{{
              row.label
            }}</span>
            @if (row.value === null && row.missing) {
              <span class="text-sm font-semibold text-attention-ink italic" i18n
                >missing on the document</span
              >
            } @else if (row.value === null) {
              <span class="text-sm text-muted italic" i18n>— not on the document</span>
            } @else {
              <span
                class="wrap-anywhere"
                [class]="
                  main
                    ? 'font-display text-lg leading-tight font-extrabold'
                    : 'text-sm font-semibold'
                "
                >{{ row.value }}</span
              >
            }
          </span>
          <span class="flex shrink-0 items-center gap-1.5 self-center">
            @if (stops(row)) {
              <span
                class="inline-flex h-6 items-center gap-1 rounded-full border border-attention-line bg-surface px-2 text-xs font-bold text-attention-ink"
              >
                <span aria-hidden="true" class="text-attention-mark">◆</span>
                @if (row.confidence !== null) {
                  <span class="tabular-nums">{{ row.confidence }} %</span>
                  <span class="sr-only" i18n>sure, please check</span>
                } @else {
                  <span class="sr-only" i18n>Please check</span>
                }
              </span>
            } @else if (row.unsure && row.confidence !== null) {
              <!-- Information: how sure, in grey, without the mark (ADR 0062). -->
              <span
                class="inline-flex h-6 items-center rounded-full border border-line bg-surface px-2 text-xs font-bold text-muted"
              >
                <span class="tabular-nums">{{ row.confidence }} %</span>
                <span class="sr-only" i18n>sure, for information</span>
              </span>
            } @else if (row.changed) {
              <span
                class="inline-flex h-6 items-center rounded-full border border-info-line bg-info-surface px-2 text-xs font-bold text-info-ink"
                i18n
                >changed</span
              >
            } @else if (row.computed) {
              <span class="text-sm font-extrabold text-muted" aria-hidden="true">=</span>
            }
          </span>
        </button>
        @if (row.derived || row.notes.length > 0 || (stops(row) && card.strip.length === 0)) {
          <div
            [id]="'about-' + row.key"
            class="flex flex-col gap-0.5 px-1.5 pb-1.5"
            [class.!px-3]="stops(row)"
            [class.!pb-2]="stops(row)"
          >
            @if (row.derived) {
              <span class="text-xs whitespace-pre-line text-muted">{{ row.derived }}</span>
            }
            <!-- In a card with a strip of its doubts, they are said there, once. -->
            @if (card.strip.length === 0) {
              @if (row.missing) {
                <span class="text-xs font-semibold text-attention-ink">
                  <span aria-hidden="true" class="text-attention-mark">◆</span>
                  {{ missingText(row) }}</span
                >
              }
              @for (doubt of row.doubts; track $index) {
                <span class="text-xs font-semibold text-attention-ink">{{ doubt }}</span>
              }
            }
            @for (note of row.notes; track $index) {
              <span class="flex gap-1.5 text-xs text-muted">
                <span aria-hidden="true">ⓘ</span>
                {{ note }}
              </span>
            }
          </div>
        }
      </div>
    </ng-template>

    <ng-template #noteMark>
      <!-- Information, not a doubt: an i in a small circle (design "Hinweise und Aufhalter"). -->
      <span
        aria-hidden="true"
        class="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-line-strong font-sans text-xs font-extrabold text-muted"
        >i</span
      >
    </ng-template>

    <ng-template #marks>
      <p class="mb-4 text-sm" i18n>
        Point at a value to mark where it stands on the document; a click, a tap or Enter keeps it
        marked. A double-click, or L on the value, goes there.
      </p>
      <dl class="grid grid-cols-[3.5rem_minmax(0,1fr)] items-start gap-x-4 gap-y-3 text-sm">
        <dt class="flex justify-center">
          <span
            class="h-3 w-8 rounded-sm bg-info-mark/10 ring-1 ring-info-mark/70"
            aria-hidden="true"
          ></span>
          <span class="sr-only" i18n>Blue outline</span>
        </dt>
        <dd i18n>Where the value you point at stands.</dd>
        <dt class="flex justify-center">
          <span
            class="h-3 w-8 rounded-sm bg-marker/35 ring-1 ring-attention-mark/60"
            aria-hidden="true"
          ></span>
          <span class="sr-only" i18n>Orange fill</span>
        </dt>
        <dd i18n>A value you clicked: it stays marked.</dd>
        <dt class="text-center font-extrabold text-attention-mark">
          <span aria-hidden="true">◆</span><span class="sr-only" i18n>Diamond</span>
        </dt>
        <dd i18n>Please check: the reason is under the value.</dd>
        <dt class="flex flex-col items-center gap-1">
          <span
            class="inline-flex h-5 items-center rounded-full border border-info-line bg-info-surface px-1.5 text-xs font-bold text-info-ink"
            i18n
            >changed</span
          >
          <span class="font-extrabold text-accent" aria-hidden="true">✎</span>
          <span class="sr-only" i18n>or a pencil on a position</span>
        </dt>
        <dd i18n>Changed by hand: the value no longer comes from the analysis.</dd>
        <dt class="text-center font-mono text-xs text-muted">98 %</dt>
        <dd i18n>How sure the analysis is of this value, shown where it is too little.</dd>
      </dl>
      @if (invoice(); as invoice) {
        <p class="mt-4 border-t border-line pt-4 text-sm text-muted" i18n>
          Action needed means: at least one value is to be checked, or the analysis is less sure on
          average than your organization allows (at least {{ invoice.minimumThreshold }} % for each
          value, {{ invoice.averageThreshold }} % on average).
        </p>
      }
    </ng-template>
  `,
})
export class InvoiceWindow {
  protected readonly ref = inject<DialogRef<InvoiceWindowResult>>(DialogRef);
  protected readonly round = ROUND_OVERLAY;
  protected readonly summary = inject<InvoiceWindowData>(DIALOG_DATA).invoice;
  private readonly api = inject(InvoicesService);
  private readonly settings = inject(SettingsService);
  private readonly charts = inject(ChartsService);
  private readonly documents = inject(DocumentsService);
  private readonly analysis = inject(AnalysisService);
  private readonly dialogs = inject(UiDialogs);
  private readonly dialog = inject(Dialog);
  private readonly organizations = inject(Organizations);
  private readonly locale = inject(LOCALE_ID);
  private readonly timezone = inject(DATE_PIPE_DEFAULT_OPTIONS, { optional: true })?.timezone;
  private readonly page = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  /** The screen's width, for the room the values column may take. */
  private readonly screen = signal(this.page.defaultView?.innerWidth ?? 0);
  /** The window's width beside a phone, where the splitter is. */
  private readonly windowWidth = computed(() => this.screen() * WINDOW_SHARE);
  protected readonly columnMin = computed(() =>
    Math.min(COLUMN_MIN, Math.round(this.windowWidth() * COLUMN_NARROW_SHARE)),
  );
  protected readonly columnMax = computed(() =>
    Math.max(this.columnMin(), Math.round(this.windowWidth() * COLUMN_SHARE)),
  );
  /** The width a viewer gave the values column, kept for the next window; null for none yet. */
  private readonly chosenColumn = signal(readColumn());
  protected readonly column = computed(() =>
    Math.min(
      this.columnMax(),
      Math.max(
        this.columnMin(),
        Math.round(
          this.chosenColumn() ?? Math.min(COLUMN_DEFAULT, this.windowWidth() * COLUMN_NARROW_SHARE),
        ),
      ),
    ),
  );
  /** "Values 40 % wide": the splitter's value in pixels says little, and grows to the left. */
  protected readonly columnText = computed(() => {
    const share = Math.round((this.column() / Math.max(1, this.windowWidth())) * 100);
    return $localize`Values ${share}:share: % wide`;
  });
  protected readonly resizing = signal(false);
  /** Where the column ends on the right while the splitter is dragged, measured once as it starts. */
  private columnEnd = 0;

  protected readonly regionOutline = FOCUS_OUTLINE_INSET;
  protected readonly insetOutline = FOCUS_OUTLINE_INSET;
  protected readonly buttonOutline = FOCUS_OUTLINE;
  protected readonly stops = stops;
  protected readonly missingText = missingText;
  private readonly marks = viewChild.required<TemplateRef<unknown>>('marks');
  private readonly region = viewChild<ElementRef<HTMLElement>>('region');
  private readonly headBar = viewChild<ElementRef<HTMLElement>>('headBar');
  /** Whether the edit open holds something unsaved: a value typed, a reason, or a position's change. */
  private readonly editDirty = () =>
    this.position() !== null
      ? (this.position()!.dirty?.() ?? false)
      : Object.keys(this.draft()).length > 0 ||
        this.reason() !== '' ||
        this.reasonWords().trim() !== '';
  private readonly content = viewChild<ElementRef<HTMLElement>>('content');

  /** The pages scroll on their own here, up and down and across. */
  protected readonly pages = new PageZoom(this.injector, () => {
    const region = this.region()?.nativeElement;
    const content = this.content()?.nativeElement;
    return region && content ? [{ vertical: region, horizontal: region, content }] : [];
  });

  protected readonly invoice = signal<InvoiceDetail | null>(null);
  protected readonly failure = signal<string | null>(null);
  /** Deleted, or its document put in the trash, meanwhile: trying again cannot help. */
  protected readonly gone = signal(false);
  private readonly response = signal<HttpResponse<Blob> | null>(null);
  protected readonly file = computed(() => this.response()?.body ?? null);
  protected readonly fileFailure = signal<string | null>(null);
  protected readonly downloading = signal(false);
  protected readonly downloadFailure = signal<string | null>(null);
  // Settles once the file shown has loaded or failed to; a download waits for it.
  private fileLoaded: Promise<void> = Promise.resolve();

  /**
   * The head as the invoice says it: from the list while it loads, then from the invoice itself, which
   * may have been analysed again since the list was read.
   */
  private readonly head = computed(() => {
    const invoice = this.invoice();
    if (!invoice) {
      return this.summary;
    }
    const read = new Map(invoice.values.map((value) => [value.field, value]));
    return {
      status: invoice.status,
      checked: invoice.checked != null,
      sender: read.get('sender.name')?.printed ?? null,
      kind: read.get('document.kind')?.value ?? null,
      number: read.get('identity.invoiceNumber')?.printed ?? null,
      invoiceDate: read.get('identity.invoiceDate')?.value ?? null,
    };
  });
  protected readonly status = computed(() => this.head().status);
  protected readonly checked = computed(() => this.head().checked ?? false);
  protected readonly title = computed(() => this.head().sender ?? $localize`Sender not found`);

  /** "Invoice RE-2026-11-4711 of 16 Nov 2026", as far as the document says it. */
  protected readonly identity = computed(() => {
    const head = this.head();
    const kind = kindLabel(head.kind) ?? $localize`:kind of document:Invoice`;
    const number = head.number;
    // Only a day read as one: a date the analysis could not read stays out of the head.
    const date =
      head.invoiceDate && /^\d{4}-\d{2}-\d{2}$/.test(head.invoiceDate)
        ? calendarDay(head.invoiceDate, this.locale)
        : null;
    if (number && date) {
      return $localize`${kind}:kind: ${number}:number: of ${date}:date:`;
    }
    if (number) {
      return $localize`${kind}:kind: · ${number}:number:`;
    }
    return date
      ? $localize`${kind}:kind: of ${date}:date:`
      : $localize`${kind}:kind: without a number`;
  });

  protected readonly groups = computed<ValueGroup[]>(() => {
    const invoice = this.invoice();
    return invoice ? valueGroups(invoice, this.locale, this.chart()) : [];
  });

  /**
   * The accounts of the organization's chart in use, by number, for their names and the search in
   * "Bearbeiten"; null until loaded, or when they could not be: the numbers then stand alone.
   */
  protected readonly chart = signal<ReadonlyMap<string, ChartAccount> | null>(null);
  /** Whether the positions show accounts: once an assignment ran or a person chose one. */
  protected readonly hasAccounts = computed(() => {
    const invoice = this.invoice();
    return !!invoice && showsAccounts(invoice);
  });
  /** How many answers set the invoice: a poll read before the last of them is dropped. */
  private answers = 0;
  /** Counted up to ask again while the accounts are being chosen, after a poll that did not set them. */
  private readonly askAgain = signal(0);
  /** The position whose "Warum?" is open. */
  protected readonly why = signal<string | null>(null);
  /** Lines and amounts are gross or net, as the invoice prints them. */
  private readonly gross = computed(
    () => this.invoice()?.values.find((value) => value.field === 'amountsAre')?.value === 'GROSS',
  );
  protected readonly amountLabel = computed(() =>
    this.gross() ? $localize`Gross` : $localize`Net`,
  );
  /**
   * What holds the check, said beside its button: a stopping doubt neither corrected nor continued
   * past (#531, ADR 0061, 0062), else an account that needs a person (ADR 0053).
   */
  protected readonly checkBlock = computed(() =>
    this.continuable()
      ? $localize`Clear what holds the invoice, or analyse it anyway, before it is checked.`
      : this.accountsBlock(),
  );
  /**
   * What keeps the invoice from being checked for its accounts (#490), as the bar says it; null when
   * nothing does.
   */
  private readonly accountsBlock = computed(() => {
    const hold = this.accountsHold();
    switch (hold?.kind) {
      case undefined:
        return null;
      case 'running':
        return $localize`The accounts are being chosen. The invoice can be checked once they are.`;
      case 'waiting':
        return $localize`Accounts follow once what holds the invoice is cleared.`;
      case 'open':
        return hold.open === 1
          ? $localize`1 position needs your check before the invoice can be checked.`
          : $localize`${hold.open}:count: positions need your check before the invoice can be checked.`;
    }
  });
  /** What of the accounts holds the check, if anything: their choice under way or waiting, or open ones. */
  private readonly accountsHold = computed<
    { kind: 'running' } | { kind: 'waiting' } | { kind: 'open'; open: number } | null
  >(() => {
    const invoice = this.invoice();
    if (!invoice || invoice.checked) {
      return null;
    }
    const rows = this.groups()
      .filter((group) => group.key === 'positions')
      .flatMap((group) => group.rows)
      .filter((row) => row.parts);
    if (
      !accountsNeedAction(
        invoice,
        rows.map((row) => row.parts!.place),
      )
    ) {
      return null;
    }
    switch (invoice.accountAssignment) {
      case 'RUNNING':
        return { kind: 'running' };
      case 'WAITING':
        return { kind: 'waiting' };
    }
    // As accountsNeedAction counts them: a missing account only once the assignment ended.
    const ended = invoice.accountAssignment === 'DONE' || invoice.accountAssignment === 'FAILED';
    return {
      kind: 'open',
      open: rows.filter(
        (row) =>
          !!accountAt(invoice, row.parts!.place)?.stops.length || (ended && !row.account?.number),
      ).length,
    };
  });
  /** The word above "Mark as checked": what holds it, short, or that nothing does (#532). */
  protected readonly checkLine = computed<{ tone: 'attention' | 'busy' | 'done'; text: string }>(
    () => {
      const hold = this.accountsHold();
      if (this.checked()) {
        return { tone: 'done', text: $localize`:check line:Checked` };
      }
      if (this.continuable() || hold?.kind === 'waiting') {
        return { tone: 'attention', text: $localize`Action needed` };
      }
      if (hold?.kind === 'running') {
        return { tone: 'busy', text: $localize`Accounts in progress` };
      }
      if (hold?.kind === 'open') {
        return {
          tone: 'attention',
          text: hold.open === 1 ? $localize`Check the account` : $localize`Check the accounts`,
        };
      }
      return { tone: 'done', text: $localize`Ready` };
    },
  );

  /** The values to check, in the order they are shown. */
  protected readonly toCheck = computed(() =>
    this.groups().flatMap((group) => group.rows.filter(listed).map((row) => ({ group, row }))),
  );

  /** The values with information only (ADR 0062), in the order they are shown. */
  protected readonly toNote = computed(() =>
    this.groups().flatMap((group) =>
      group.rows.filter((row) => row.notes.length > 0 || row.unsure).map((row) => ({ group, row })),
    ),
  );
  /** How much the section of information holds: its values, and the average when it is low. */
  protected readonly notesCount = computed(
    () => this.toNote().length + (this.lowAverage() ? 1 : 0),
  );
  /**
   * Whether anything stops the invoice (ADR 0062), as the backend says it, not only as the rows the
   * window maps show it: its status, the stopping doubts no one confirmed, which include the values
   * missing, and the accounts' stopping doubts.
   */
  protected readonly stopped = computed(() => {
    const invoice = this.invoice();
    return (
      !!invoice &&
      (this.toCheck().length > 0 ||
        invoice.status === 'ACTION_NEEDED' ||
        invoice.openDoubts.length > 0 ||
        (invoice.accounts ?? []).some((account) => account.stops.length > 0))
    );
  });
  /** The values the open stopping doubts are of, each named once, as a continuation confirms them. */
  protected readonly openFields = computed(() => [
    ...new Set(
      (this.invoice()?.openDoubts ?? []).map(({ field }) => fieldName(field, this.locale)),
    ),
  ]);

  /** The stopping doubts open, neither corrected nor continued past (ADR 0061). */
  protected readonly openDoubts = computed(() => this.invoice()?.openDoubts.length ?? 0);
  /**
   * Whether the invoice may go on despite its doubts (ADR 0061): while its reading has doubts no one
   * confirmed, which the backend names. Offered in the bar of the check, which only members who may
   * edit documents have.
   */
  protected readonly continuable = computed(() => this.openDoubts() > 0);
  /** Who continued the invoice despite its doubts, when, and in what words. */
  protected readonly continuedNote = computed(() => {
    const continued = this.invoice()?.continued;
    if (!continued) {
      return null;
    }
    const count = continued.doubts.length;
    const name = personName(continued.by) ?? $localize`:after "continued by":a deleted account`;
    const date = formatDate(continued.at, 'mediumDate', this.locale, this.timezone);
    const time = formatDate(continued.at, 'shortTime', this.locale, this.timezone);
    return {
      title:
        count === 1
          ? $localize`Continued despite 1 doubt`
          : $localize`Continued despite ${count}:count: doubts`,
      who: $localize`by ${name}:name: on ${date}:date:, ${time}:time:`,
      note: continued.note ? $localize`“${continued.note}:note:”` : null,
    };
  });

  /** The part of the invoice the right column shows (design 4B); what to check first while anything is open. */
  private readonly chosenTab = signal<Tab | null>(null);
  protected readonly tab = computed<Tab>(
    () => this.chosenTab() ?? (this.stopped() || this.notesCount() > 0 ? 'check' : 'values'),
  );
  protected readonly tabs = computed(() => {
    const positions = this.positions();
    const doubts = this.sides().reduce((sum, each) => sum + each.doubts, 0);
    const notes = this.groups()
      .filter((group) => group.key !== 'positions')
      .reduce((sum, group) => sum + group.notes, 0);
    return [
      {
        key: 'check' as const,
        label: $localize`:tab|The tab of what to check first:Check`,
        count: this.toCheck().length,
        doubts: true,
        notes: this.notesCount(),
      },
      {
        key: 'values' as const,
        label: $localize`:tab:Values`,
        count: doubts,
        doubts: true,
        notes,
      },
      ...(positions
        ? [
            {
              key: 'positions' as const,
              label: $localize`:tab:Positions`,
              count: this.positionRows().length,
              doubts: false,
              notes: 0,
            },
          ]
        : []),
      {
        key: 'afa' as const,
        label: $localize`:tab|Depreciation for wear and tear (AfA):Depreciation`,
        count: 0,
        doubts: false,
        notes: 0,
      },
      {
        key: 'history' as const,
        label: $localize`:tab:History`,
        count: 0,
        doubts: false,
        notes: 0,
      },
    ];
  });

  /** The side of the values shown; the one with doubts at the start, the invoice's if both or none. */
  private readonly chosenSide = signal<Side | null>(null);
  protected readonly sides = computed(() => {
    const doubts = (side: Side) =>
      this.groups()
        .filter((group) => group.key !== 'positions' && sideOf(group) === side)
        .reduce((sum, group) => sum + group.doubts, 0);
    return [
      {
        key: 'invoice' as const,
        label: $localize`:side of the values:Invoice`,
        doubts: doubts('invoice'),
      },
      {
        key: 'amounts' as const,
        label: $localize`:side of the values:Amounts`,
        doubts: doubts('amounts'),
      },
    ];
  });
  protected readonly side = computed<Side>(
    () => this.chosenSide() ?? this.sides().find((each) => each.doubts > 0)?.key ?? 'invoice',
  );

  /** The groups of the side shown, each a card: its main value large, the others under it. */
  protected readonly cards = computed(() =>
    this.groups()
      .filter((group) => group.key !== 'positions' && sideOf(group) === this.side())
      .map((group) => ({
        group,
        main: group.rows.find((row) => row.key === MAIN_VALUE[group.key]) ?? null,
        rest: group.rows.filter((row) => row.key !== MAIN_VALUE[group.key]),
        // The amounts depend on each other: their doubts are said once, at the card's bottom.
        strip:
          group.key === 'amounts'
            ? [
                ...new Set(
                  group.rows.flatMap((row) => [
                    ...(row.missing ? [missingText(row)] : []),
                    ...row.doubts,
                  ]),
                ),
              ]
            : [],
      })),
  );

  protected readonly positions = computed(
    () => this.groups().find((group) => group.key === 'positions') ?? null,
  );
  /** The positions themselves, without their sum. */
  protected readonly positionRows = computed(
    () => this.positions()?.rows.filter((row) => !row.computed) ?? [],
  );
  protected readonly positionsSum = computed(
    () => this.positions()?.rows.find((row) => row.computed) ?? null,
  );
  /** The positions without an account, for the filter "Ohne Konto". */
  protected readonly unassigned = computed(() =>
    this.positionRows().filter((row) => !row.account?.number),
  );
  protected readonly filter = signal<'all' | 'unassigned'>('all');
  protected readonly shownPositions = computed(() =>
    this.filter() === 'all' ? this.positionRows() : this.unassigned(),
  );
  /** The sum under the positions, net or gross as they are printed. */
  protected readonly sumLabel = computed(() =>
    this.gross() ? $localize`Gross sum` : $localize`Net sum`,
  );

  /** What people did with the invoice, the latest first: each field's last change, and the check. */
  protected readonly history = computed(() => {
    const invoice = this.invoice();
    if (!invoice) {
      return [];
    }
    const rows = this.groups().flatMap((group) => group.rows.map((row) => ({ group, row })));
    const named = (field: string) => {
      const found = rows.find(({ row }) => row.fields.includes(field));
      if (found) {
        return `${found.group.label} · ${found.row.label}`;
      }
      const position = /^positions\[(\d+)]/.exec(field);
      return position ? $localize`Position ${Number(position[1]) + 1}:number:` : field;
    };
    const entries = (invoice.changes ?? []).map((change) => {
      const name = personName(change.changedBy) ?? $localize`:after "changed by":a deleted account`;
      const at = formatDate(change.changedAt, 'short', this.locale, this.timezone);
      const reason = changeReason(change);
      return {
        at: Date.parse(change.changedAt),
        what: change.enteredByHand
          ? $localize`${named(change.field)}:field: entered by hand`
          : $localize`${named(change.field)}:field: changed`,
        who: reason ? `${name} · ${at} · ${reason}` : `${name} · ${at}`,
      };
    });
    if (invoice.checked) {
      entries.push({
        at: Date.parse(invoice.checked.at),
        what: $localize`Marked as checked`,
        who: `${personName(invoice.checked.by) ?? $localize`:after "checked by":a deleted account`} · ${formatDate(invoice.checked.at, 'short', this.locale, this.timezone)}`,
      });
    }
    return entries.sort((a, b) => b.at - a.at);
  });

  /** The analysis was less sure of the invoice on average than asked: information (ADR 0062). */
  protected readonly lowAverage = computed(() => {
    const invoice = this.invoice();
    if (!invoice || invoice.averageConfidence >= invoice.averageThreshold) {
      return null;
    }
    return $localize`Read with only ${invoice.averageConfidence}:average: % confidence on average.`;
  });

  /** A value or a group (`group:<key>`) pointed at: its places are outlined, nothing scrolls. */
  protected readonly hot = signal<string | null>(null);
  /** A value clicked: its places stay marked. */
  protected readonly held = signal<string | null>(null);
  /** A value jumped to: marked strongly for a moment and scrolled into view. */
  private readonly focused = signal<string | null>(null);
  protected readonly located = signal('');
  /** The pages could not be drawn, though the file came. */
  protected readonly unshowable = signal(false);
  private focusTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly toast = viewChild.required(UiToast);

  /** What the page shows: what is jumped to over what is held over what is pointed at. */
  protected readonly pageMarks = computed<PageMark[]>(() => {
    const rows = this.groups().flatMap((group) => group.rows.map((row) => ({ group, row })));
    const hot = this.hot();
    const placesOf = (key: string | null) =>
      rows
        .filter(({ group, row }) => row.key === key || `group:${group.key}` === key)
        .flatMap(({ row }) => row.places);
    // One mark per place, the strongest: a place pointed at and held, or shown for two values,
    // such as the period and the service derived from it, is not drawn twice.
    const marks = new Map<string, PageMark>();
    const add = (key: string | null, kind: PageMark['kind']) =>
      placesOf(key).forEach((place) =>
        marks.set(JSON.stringify([place.page, place.x, place.y, place.width, place.height]), {
          ...place,
          kind,
        }),
      );
    // While a group is edited, its own marks only: others would mix with its numbers.
    if (!this.editing()) {
      add(hot, 'hover');
      add(this.held(), 'held');
      add(this.focused(), 'focus');
    }
    // While a group is edited, each of its values with a place, numbered as its field in the form; the
    // field in focus strongly, and scrolled to.
    const badges = this.badges();
    for (const field of this.fieldsInEdit()) {
      const kind = this.editFocus() === field.field ? 'focus' : 'edit';
      field.places.forEach((place) =>
        marks.set(JSON.stringify([place.page, place.x, place.y, place.width, place.height]), {
          ...place,
          kind,
          label: this.tagsHidden().has(field.field) ? undefined : String(badges.get(field.field)),
        }),
      );
    }
    return [...marks.values()];
  });

  protected readonly canEdit = computed(() => this.organizations.can('EDIT_DOCUMENTS'));
  /** The group being edited (#352, design canvas version 114, "Rechnung"); one at a time. */
  protected readonly editing = signal<ValueGroup['key'] | null>(null);
  /** What the person typed, by field; a field not in it stands as it is. */
  protected readonly draft = signal<Record<string, string>>({});
  /** Saving was tried: a rate or an amount typed that is none is said from then on (#526, #527). */
  private readonly ratesTried = signal(false);
  /** A rate typed beside the list, or an amount, that is none, by field, once saving was tried. */
  protected readonly rateErrors = computed<Record<string, string>>(() =>
    !this.ratesTried()
      ? {}
      : Object.fromEntries(
          // Only what is given now: a value as it stands is not sent, so it stops nothing, as the
          // backend judges only rates given now (#526); "$1,234.56" as printed stays as it is.
          this.fieldsInEdit()
            .filter((field) => this.draft()[field.field] !== undefined)
            .map((field): [string, string | null] => {
              const text = this.draft()[field.field]!;
              return [
                field.field,
                field.rate && !isRate(text)
                  ? rateError()
                  : field.amount && !isAmount(text)
                    ? amountError()
                    : field.unit && !isUnitNumber(text, field.unit)
                      ? unitError(field.unit)
                      : null,
              ];
            })
            .filter((entry): entry is [string, string] => entry[1] !== null),
        ),
  );
  /** The currency the amounts are shown in: as chosen in the form, else as the invoice has it. */
  protected readonly editCurrency = computed(
    () =>
      this.draft()['amounts.currency'] ??
      this.fieldsInEdit().find((field) => field.currency)?.text ??
      'EUR',
  );
  protected readonly currencySign = currencySign;

  /** A field's hint: the currency's reach; an amount's printed form where the number now differs. */
  protected fieldHint(field: EditField): string | undefined {
    if (field.currency) {
      return $localize`Applies to every amount of this invoice.`;
    }
    const now = this.draft()[field.field];
    return (field.amount || field.unit) &&
      field.printed &&
      now !== undefined &&
      now.trim() !== field.text
      ? $localize`On the document: ${field.printed}:printed:`
      : undefined;
  }
  protected readonly notOnTheDocument = notOnTheDocument();
  protected readonly inCurrency = inCurrency;
  protected readonly inUnit = inUnit;
  protected readonly unitSign = unitSign;
  protected readonly reason = signal<ValueChange.ReasonEnum | ''>('');
  protected readonly reasonWords = signal('');
  protected readonly reasonError = signal<string | null>(null);
  protected readonly saving = signal(false);
  /**
   * Not while a group is edited or a change is saved: two changes at once would each come back
   * without the other, and the later answer would hide the earlier change.
   */
  protected readonly mayChangePositions = computed(
    () => this.editedGroup() === null && !this.saving() && !this.checked() && !this.checking(),
  );
  protected readonly saveFailure = signal<string | null>(null);
  protected readonly checking = signal(false);
  protected readonly checkFailure = signal<string | null>(null);

  /** Who checked the invoice and when; as changes name people, none for a deleted account. */
  protected readonly checkedNote = computed(() => {
    const check = this.invoice()?.checked;
    if (!check) {
      return null;
    }
    const name = personName(check.by) ?? $localize`:after "checked by":a deleted account`;
    const at = formatDate(check.at, 'mediumDate', this.locale, this.timezone);
    return $localize`Checked by ${name}:name: on ${at}:date:`;
  });
  /** The field of the form in focus: its place is marked strongly. */
  protected readonly editFocus = signal<string | null>(null);
  /** Fields whose number is turned off on the page, where numbers crowd; all on at the start. */
  protected readonly tagsHidden = signal<ReadonlySet<string>>(new Set());
  // Counts the edits begun: an answer for an earlier one is not applied to a later one.
  private editSession = 0;
  /** Whether a person's change was saved, for the list that opened the window to read it again. */
  readonly changed = signal(false);
  protected readonly fieldsInEdit = computed(() => {
    const invoice = this.invoice();
    const group = this.groups().find((each) => each.key === this.editing());
    return invoice && group ? editFields(group, invoice) : [];
  });
  /** The rates the amounts' form shows: as many as the invoice has, at least one, more as added (#528). */
  protected readonly ratesShown = linkedSignal<
    { group: string | null; fields: EditField[] },
    number
  >({
    source: () => ({ group: this.editing(), fields: this.fieldsInEdit() }),
    computation: ({ group, fields }, previous) => {
      let shown = 1;
      fields.forEach((field) => {
        const index = RATE_PART.exec(field.field)?.[1];
        if (index !== undefined && field.text.trim()) {
          shown = Math.max(shown, Number(index) + 1);
        }
      });
      // The invoice loaded again while the form is open keeps the rates a person added there.
      return previous && previous.source.group === group ? Math.max(shown, previous.value) : shown;
    },
  });
  /** The amounts' form as groups: each rate shown, the totals, and the rest as they come; none for another group. */
  protected readonly amountLayout = computed(() => {
    if (this.editing() !== 'amounts') {
      return null;
    }
    const fields = this.fieldsInEdit();
    const named = new Map(fields.map((field) => [field.field, field]));
    const rates = fields.filter((field) => field.rate).length;
    const parts: [string, string][] = [
      ['rate', $localize`:VAT rate group|Part of a VAT rate in the amounts form:VAT rate`],
      ['net', $localize`Net amount`],
      ['tax', $localize`:VAT rate group|Part of a VAT rate in the amounts form:VAT`],
    ];
    const totals = TOTALS.map((name) => named.get(name)).filter((field) => !!field);
    return {
      rates: Array.from({ length: Math.min(this.ratesShown(), rates) }, (_, index) => ({
        index,
        parts: parts.map(([part, label]) => ({
          field: named.get(`amounts.rates[${index}].${part}`)!,
          label,
        })),
      })),
      canAdd: this.ratesShown() < rates,
      totals,
      currency: fields.find((field) => field.currency),
      rest: fields.filter(
        (field) => !RATE_PART.test(field.field) && !TOTALS.includes(field.field) && !field.currency,
      ),
    };
  });

  /**
   * Said after a field's label to a screen reader only: the card a short label belongs to, and the
   * unit or currency shown beside the input, unless the label says it already ("In days").
   */
  protected heardWith(field: EditField, label: string, context?: string): string | undefined {
    const unit = field.amount
      ? inCurrency(this.editCurrency())
      : field.unit
        ? inUnit(field.unit)
        : undefined;
    const said = [context, unit?.toLowerCase() === label.toLowerCase() ? undefined : unit];
    return said.filter((each) => !!each).join(', ') || undefined;
  }

  /** The identity's and the payment's forms as cards; what no card names after them; none for another group. */
  protected readonly editSections = computed(() => {
    const spec = SECTIONS[this.editing() ?? ''];
    if (!spec) {
      return null;
    }
    const fields = this.fieldsInEdit();
    const named = new Map(fields.map((field) => [field.field, field]));
    const placed = new Set(spec.flatMap((section) => section.rows.flat().map(([name]) => name)));
    return {
      sections: spec
        .map((section) => ({
          key: section.key,
          title: section.title(),
          rows: section.rows
            .map((row) => ({
              parts: row
                .filter(([name]) => named.has(name))
                .map(([name, label]) => ({
                  field: named.get(name)!,
                  label: label?.(),
                  // A short label, "Until", says its card to a screen reader too.
                  context: section.short ? section.title() : undefined,
                })),
              // A row keeps its columns when one of its fields is missing: the others stay in place.
              // A postcode needs only a few digits: the city beside it takes the rest.
              columns: row[0][0].endsWith('.postcode') ? POSTCODE_ROW : COLUMNS[row.length],
            }))
            .filter((row) => row.parts.length > 0),
        }))
        .filter((section) => section.rows.length > 0),
      rest: fields.filter((field) => !placed.has(field.field)),
    };
  });

  protected rateHeading(index: number): string {
    return $localize`VAT rate ${index + 1}:number:`;
  }

  protected removeRateLabel(index: number): string {
    return $localize`Remove VAT rate ${index + 1}:number:`;
  }

  protected addRate(): void {
    const index = this.ratesShown();
    this.ratesShown.set(index + 1);
    this.focusSelector(`[data-field="amounts.rates[${index}].rate"]`);
  }

  /** The rates after it move up a place; the last one shown is then none, as a rate left empty is. */
  protected removeRate(index: number): void {
    const shown = this.ratesShown();
    const now = (field: string) =>
      this.draft()[field] ?? this.fieldsInEdit().find((each) => each.field === field)?.text ?? '';
    const moved: Record<string, string> = {};
    for (let place = index; place < shown; place++) {
      for (const part of ['rate', 'net', 'tax']) {
        moved[`amounts.rates[${place}].${part}`] =
          place + 1 < shown ? now(`amounts.rates[${place + 1}].${part}`) : '';
      }
    }
    this.draft.update((draft) => ({ ...draft, ...moved }));
    this.ratesShown.set(shown - 1);
    this.focusSelector(
      shown - 1 > 1 ? `[data-remove-rate="${Math.min(index, shown - 2)}"]` : '#add-rate',
    );
  }

  /** Each field with a place gets a number, at its place on the page and at its field. */
  /** The fields as the form shows them, top to bottom: the numbers run in that order. */
  private readonly shownFields = computed(() => {
    const sections = this.editSections();
    if (sections) {
      return [
        ...sections.sections.flatMap((section) =>
          section.rows.flatMap((row) => row.parts.map((part) => part.field)),
        ),
        ...sections.rest,
      ];
    }
    const amounts = this.amountLayout();
    if (amounts) {
      return [
        ...(amounts.currency ? [amounts.currency] : []),
        ...amounts.rates.flatMap((rate) => rate.parts.map((part) => part.field)),
        ...amounts.totals,
        ...amounts.rest,
        // Rates not shown yet keep their numbers after those shown.
        ...this.fieldsInEdit().filter((field) => RATE_PART.test(field.field)),
      ].filter((field, index, all) => all.indexOf(field) === index);
    }
    return this.fieldsInEdit();
  });
  protected readonly badges = computed(() => {
    const badges = new Map<string, number>();
    this.shownFields()
      .filter((field) => field.places.length > 0)
      .forEach((field) => badges.set(field.field, badges.size + 1));
    return badges;
  });
  protected readonly dateField = (field: string) => DATE_FIELDS.has(field);
  protected readonly periodStart = periodStart;
  /** The group's texts as they stand with what was typed, for a period's end to shade from its start. */
  protected readonly editTexts = computed(() => ({
    ...Object.fromEntries(this.fieldsInEdit().map((field) => [field.field, field.text])),
    ...this.draft(),
  }));
  /**
   * Where a group's or a position's dialog stands: in the values column's place, the pages beside
   * it; on a phone over the whole screen.
   */
  protected readonly editPanel =
    'z-20 flex min-h-0 flex-col overflow-y-auto bg-surface md:absolute md:inset-0 md:border-l md:border-line md:shadow-card max-md:fixed max-md:inset-0';
  /** The position being changed or added, in the dialog in the column's place (#507). */
  protected readonly position = signal<{
    injector: Injector;
    close: () => void;
    /** The position's number; null for one added. */
    number: number | null;
    /** Whether the dialog holds something unsaved, as it tells once drawn. */
    dirty?: () => boolean;
  } | null>(null);
  protected readonly positionDialog = PositionDialog;
  /** A group or a position is edited: the rest of the column, and the window's head, wait. */
  protected readonly editedGroup = computed(
    () => this.groups().find((each) => each.key === this.editing()) ?? null,
  );
  /**
   * A group's or a position's dialog is shown: the rest of the column and the window's head wait.
   * From what is shown, not what was asked: a group gone from a fresh reading leaves nothing inert.
   */
  protected readonly overlaid = computed(
    () => this.editedGroup() !== null || this.position() !== null,
  );

  /**
   * A button of the window's head pressed while an edit is open: asked first when something is
   * unsaved, the edit is left, then the button does what it does. Caught before the button's own
   * handlers, so a menu does not open over a question.
   */
  private readonly guardHead = async (event: Event): Promise<void> => {
    if (!this.overlaid()) {
      return;
    }
    const pressed = (event.target as HTMLElement | null)?.closest('button');
    if (!pressed) {
      return;
    }
    // Enter and Space press a button by a click, which is caught as any; of the keys, only the arrows
    // that open the menu are caught here, never another button's.
    if (
      event instanceof KeyboardEvent &&
      !(pressed.id === 'invoice-menu' && ['ArrowDown', 'ArrowUp'].includes(event.key))
    ) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (this.editDirty()) {
      const position = this.position()?.number ?? null;
      const discard = await this.dialogs.confirm({
        tone: 'warning',
        title: $localize`Unsaved changes`,
        text:
          this.position() && position !== null
            ? $localize`Your changes to position ${position}:number: are not saved yet.`
            : this.position()
              ? $localize`The new position is not saved yet.`
              : $localize`Your changes to ${this.editedGroup()?.label ?? ''}:group: are not saved yet.`,
        action: $localize`Discard changes`,
        stay: $localize`Keep editing`,
      });
      if (!discard || this.destroyRef.destroyed) {
        return;
      }
    }
    if (this.position()) {
      this.position()!.close();
    } else {
      this.cancelEdit();
    }
    afterNextRender(() => pressed.click(), { injector: this.injector });
  };
  /** Below the md breakpoint, where the edit covers the screen and the pages are not shown. */
  protected readonly phone = computed(() => this.screen() < MD_WIDTH);

  protected editLabel(group: ValueGroup): string {
    return $localize`Edit ${group.label}:group:`;
  }

  protected note(group: ValueGroup): string | null {
    const invoice = this.invoice();
    return invoice ? changeNote(group, invoice) : null;
  }

  protected readonly reasonLabel = reasonLabel;

  protected startEdit(group: ValueGroup): void {
    if (this.overlaid()) {
      return;
    }
    this.draft.set({});
    this.ratesTried.set(false);
    this.reason.set('');
    this.reasonWords.set('');
    this.reasonError.set(null);
    this.saveFailure.set(null);
    this.editSession++;
    this.tagsHidden.set(new Set());
    this.editing.set(group.key);
    // Only the group's own marks while it is edited: none pointed at or held from before.
    this.hot.set(null);
    this.held.set(null);
    const first = this.fieldsInEdit()[0];
    if (first) {
      // The form field gives its input its own id: the field is found by its name.
      this.focusSelector(`[data-field="${first.field}"]`);
    }
  }

  protected tagLabel(number: number, label: string): string {
    return $localize`Number ${number}:number: on the document: ${label}:label:`;
  }

  protected readonly editHint = $localize`Change what was read wrongly.`;
  /** Whether any number shows, at its field and on the page: the head's button turns all off, or on. */
  protected readonly numbersShown = computed(() => this.tagsHidden().size < this.badges().size);

  protected toggleNumbers(): void {
    this.tagsHidden.set(this.numbersShown() ? new Set(this.badges().keys()) : new Set());
  }

  protected toggleTag(field: string): void {
    this.tagsHidden.update((hidden) => {
      const next = new Set(hidden);
      if (!next.delete(field)) {
        next.add(field);
      }
      return next;
    });
  }

  protected cancelEdit(): void {
    this.editSession++;
    const group = this.editing();
    this.editing.set(null);
    this.editFocus.set(null);
    if (group) {
      this.focusGroup(group);
    }
  }

  /** Esc leaves an edit, not the window: the window closes with a second one. */
  protected escapeEdit(event: Event): void {
    if (this.position()) {
      event.stopPropagation();
      this.position()!.close();
    } else if (this.editedGroup()) {
      event.stopPropagation();
      this.cancelEdit();
    }
  }

  protected type(field: string, text: string): void {
    this.draft.update((draft) => ({ ...draft, [field]: text }));
  }

  /** Saves what changed in the group, with the reason; the invoice comes back judged again (ADR 0045). */
  protected async save(): Promise<void> {
    const invoice = this.invoice();
    const group = this.editing();
    if (!invoice || !group || this.saving()) {
      return;
    }
    const words = this.reasonWords().trim();
    if (this.reason() === 'OTHER' && !words) {
      this.reasonError.set($localize`Please describe the reason in your own words.`);
      this.focusSelector('[data-field="reason-words"]');
      return;
    }
    // A rate typed beside the list is said where it is, before anything is sent (#526).
    this.ratesTried.set(true);
    const wrongRate = Object.keys(this.rateErrors())[0];
    if (wrongRate) {
      const rate = this.fieldsInEdit().find((field) => field.field === wrongRate)?.rate;
      this.focusSelector(rate ? `[data-field="${wrongRate}-own"]` : `[data-field="${wrongRate}"]`);
      return;
    }
    const standing = new Map(this.fieldsInEdit().map((field) => [field.field, field.text]));
    const rates = new Set(
      this.fieldsInEdit()
        .filter((field) => field.rate)
        .map((f) => f.field),
    );
    // A rate written otherwise, "19 %" for the printed "19%", is the same rate: no change.
    const values = Object.fromEntries(
      Object.entries(this.draft()).filter(([field, text]) =>
        rates.has(field)
          ? !sameRate(text, standing.get(field) ?? '')
          : text.trim() !== (standing.get(field) ?? '').trim(),
      ),
    );
    // A percent keeps its sign as given, as a rate does: "3 %", for what is computed from it.
    for (const each of this.fieldsInEdit()) {
      if (each.unit === 'percent' && values[each.field]?.trim()) {
        values[each.field] = `${values[each.field].trim()} %`;
      }
    }
    // An amount is given as a number, without the sign the analysis took the currency from when the
    // document did not print it on its own: the currency shown goes with it, or it would be lost.
    const currency = this.fieldsInEdit().find((field) => field.currency);
    if (
      currency &&
      !currency.printed &&
      this.editCurrency() &&
      !(currency.field in values) &&
      this.fieldsInEdit().some((field) => field.amount && field.field in values)
    ) {
      values[currency.field] = this.editCurrency();
    }
    if (Object.keys(values).length === 0) {
      // Said, not only done: a reason chosen is not kept without a change it belongs to.
      this.cancelEdit();
      this.toast().say($localize`Nothing has changed, so nothing was saved.`);
      return;
    }
    this.saving.set(true);
    this.saveFailure.set(null);
    const session = this.editSession;
    // The invoice changed whatever the edit does now: the answer counts for the invoice.
    const current = () => !this.destroyRef.destroyed && session === this.editSession;
    const outcome = await this.send(
      this.api.changeInvoiceValues(invoice.id, {
        values,
        reason: this.reason() || undefined,
        reasonText: this.reason() === 'OTHER' ? words : undefined,
      }),
    );
    this.saving.set(false);
    if (!current()) {
      return;
    }
    if (outcome === 'saved') {
      this.editing.set(null);
      this.editFocus.set(null);
      this.announce($localize`The changes are saved.`);
      this.focusGroup(group);
    } else if (outcome.ends) {
      // Saving it again could only fail again: the form goes, and the toast says why.
      this.editing.set(null);
      this.editFocus.set(null);
      this.toast().say(outcome.text);
      if (outcome.checked) {
        await this.refresh(invoice.id);
        if (current()) {
          this.focusSelector('#check');
        }
      } else {
        this.focusGroup(group);
      }
    } else {
      this.fail(outcome.text);
    }
  }

  protected positionNumber(row: ValueRow): number {
    return positionNumber(row);
  }

  protected positionTitle(row: ValueRow): string {
    return $localize`Position ${positionNumber(row)}:number:`;
  }

  /** "10 Pak. × 4,29 € · 19 %", as printed; what is not printed is left out. */
  protected quantityLine(row: ValueRow): string | null {
    const parts = row.parts;
    if (!parts) {
      return null;
    }
    const price =
      parts.quantity && parts.unitPrice
        ? `${parts.quantity} × ${parts.unitPrice}`
        : (parts.quantity ?? parts.unitPrice);
    return [price, parts.rate].filter((part) => part).join(' · ') || null;
  }

  protected wide(row: ValueRow): boolean {
    return (
      WIDE.has(row.key) ||
      row.key.startsWith('note') ||
      stops(row) ||
      row.notes.length > 0 ||
      !!row.derived ||
      (row.value?.length ?? 0) > HALF_WIDTH
    );
  }

  protected labelledMain(row: ValueRow): boolean {
    return LABELLED_MAIN.has(row.key);
  }

  /** What is said under a value, and the strip of its card's doubts where they are said there. */
  protected describedBy(row: ValueRow, strip: boolean): string | null {
    const ids = [
      row.derived || row.notes.length > 0 || (stops(row) && !strip) ? `about-${row.key}` : null,
      stops(row) && strip ? 'doubts-amounts' : null,
    ].filter((id) => id);
    return ids.length > 0 ? ids.join(' ') : null;
  }

  protected pickSide(side: Side): void {
    this.chosenSide.set(side);
  }

  /** "401 · Input tax 19 %"; "A" says the automatic account computes the tax itself. */
  protected keyText(account: RowAccount): string {
    if (account.key === 'A') {
      return $localize`A · automatic account, input tax in the account`;
    }
    return account.key ? keyLabel(account.key) : $localize`:booking key:none`;
  }

  /** The account part of "Bearbeiten", for a position the assignment gives accounts to. */
  private accountData(
    invoice: InvoiceDetail,
    index: number,
  ): PositionDialogData['account'] | undefined {
    if (!this.hasAccounts()) {
      return undefined;
    }
    const chart = this.chart();
    const kept = accountAt(invoice, index);
    const row = kept ? rowAccount(kept, chart) : null;
    return {
      number: row?.number ?? null,
      // "A" is no key: the automatic account computes the tax itself.
      key: row?.key && row.key !== 'A' ? row.key : null,
      candidates: (row?.candidates ?? []).map(({ number, name, similarity, earlier }) => ({
        number,
        name,
        similarity,
        earlier,
      })),
      earlierNote: this.earlierNote(),
      // Read as it loads: a dialog opened before the chart came gets its search once it does.
      chart: this.chart.asReadonly(),
    };
  }

  /**
   * What an earlier choice says: the counterparty learning knows it by is the supplier, or the
   * customer on a self-billing credit note (ADR 0053).
   */
  protected readonly earlierNote = computed(() =>
    this.head().kind === 'GUTSCHRIFT'
      ? $localize`Chosen before for a similar position of this customer`
      : $localize`Chosen before for a similar position of this supplier`,
  );

  protected toggleWhy(row: ValueRow): void {
    this.why.set(this.why() === row.key ? null : row.key);
  }

  /** "Edit position 3: Kopierpapier A4" for a screen reader, which hears the buttons apart from the line. */
  protected positionLabel(action: 'edit' | 'remove', row: ValueRow): string {
    const number = positionNumber(row);
    return action === 'edit'
      ? $localize`Edit position ${number}:number:: ${row.label}:label:`
      : $localize`Remove position ${number}:number:: ${row.label}:label:`;
  }

  protected addPosition(): void {
    const invoice = this.invoice();
    if (invoice) {
      this.openPosition(invoice, nextPosition(invoice), null, null);
    }
  }

  protected editPosition(row: ValueRow): void {
    const invoice = this.invoice();
    if (invoice) {
      this.openPosition(invoice, positionNumber(row) - 1, positionNumber(row), row.value);
    }
  }

  /** Asks first; the position then counts as not on the invoice, and the sum is checked again. */
  protected async removePosition(row: ValueRow): Promise<void> {
    const invoice = this.invoice();
    if (!invoice) {
      return;
    }
    const number = positionNumber(row);
    const removing = await this.dialogs.confirm({
      title: $localize`Remove position ${number}:number:?`,
      text: $localize`The position then counts as not on the invoice. The sum of the positions is compared with the invoice again.`,
      action: $localize`Remove`,
      items: [{ name: row.label, detail: row.value ?? '' }],
    });
    if (!removing || this.destroyRef.destroyed) {
      return;
    }
    // Every part not on the document: the line keeps its place, so the others keep theirs (ADR 0052).
    const values = Object.fromEntries(
      POSITION_PARTS.map((part) => [`positions[${number - 1}].${part}`, '']),
    );
    this.saving.set(true);
    const outcome = await this.send(this.api.changeInvoiceValues(invoice.id, { values }));
    this.saving.set(false);
    if (this.destroyRef.destroyed) {
      return;
    }
    if (outcome === 'saved') {
      this.held.set(null);
      this.announce($localize`The position is removed.`);
      this.focusPositions();
    } else {
      this.toast().say(outcome.text);
      if (outcome.checked) {
        await this.refresh(invoice.id);
      }
      if (outcome.ends && !this.destroyRef.destroyed) {
        // The button that asked is gone with the rights or the check.
        this.focusSelector(outcome.checked ? '#check' : '#tab-positions');
      }
    }
  }

  /** Asks for the confirmation, then continues; the invoice comes back judged again (ADR 0061). */
  protected continueAnyway(): void {
    const invoice = this.invoice();
    if (!invoice) {
      return;
    }
    const opener = this.page.activeElement as HTMLElement | null;
    const data: ContinueDialogData = {
      // Exactly the doubts a continuation now confirms, each value named once.
      doubts: this.openFields(),
      send: async (note) => {
        try {
          const continued = await firstValueFrom(this.api.continueInvoice(invoice.id, { note }));
          if (!this.destroyRef.destroyed) {
            this.show(continued);
            this.changed.set(true);
            this.announce($localize`Continued. The accounts are being sought.`);
          }
          return true;
        } catch (error) {
          const failure = apiFailure(error);
          const rejected = (status: number) =>
            failure.kind === 'rejected' && failure.status === status;
          if (rejected(HttpStatusCode.Forbidden)) {
            // Rights come with the list of organizations: loaded again, the bar goes with the
            // button that opened the dialog, which closes, as trying again could only fail again.
            await this.organizations.selectAny().catch(() => undefined);
            if (!this.destroyRef.destroyed) {
              this.toast().say($localize`You may no longer change invoices in this organization.`);
            }
            return true;
          }
          if (rejected(HttpStatusCode.UnprocessableEntity) || rejected(HttpStatusCode.Conflict)) {
            // Changed meanwhile, by a correction or a check: shown as it now is.
            await this.refresh(invoice.id);
            return rejected(HttpStatusCode.Conflict)
              ? $localize`The invoice has been checked meanwhile.`
              : $localize`The invoice has no doubts any more that need confirming.`;
          }
          return apiFailureMessage(failure);
        }
      },
    };
    const ref = this.dialog.open<void, ContinueDialogData, ContinueDialog>(ContinueDialog, {
      data,
      ariaModal: true,
      ariaLabelledBy: 'continue-dialog-title',
      ariaDescribedBy: 'continue-dialog-text continue-dialog-doubts',
      autoFocus: '[data-initial-focus]',
      // Restored here: the button that opened it goes once the invoice continued.
      restoreFocus: false,
      backdropClass: 'bg-ink/45',
      panelClass: ROUND_OVERLAY_PANE,
      maxWidth: 'none',
    });
    // Never outlives the window it changes.
    const stop = this.destroyRef.onDestroy(() => ref.close());
    ref.closed.subscribe(() => {
      stop();
      if (this.destroyRef.destroyed) {
        return;
      }
      // Once the invoice it answered is drawn: the button that opened it may be gone with it, and
      // the whole bar with the right to edit.
      afterNextRender(
        () =>
          (opener?.isConnected
            ? opener
            : (this.page.getElementById('check') ?? this.page.getElementById(`tab-${this.tab()}`))
          )?.focus(),
        { injector: this.injector },
      );
    });
  }

  private openPosition(
    invoice: InvoiceDetail,
    index: number,
    number: number | null,
    amount: string | null,
  ): void {
    // One edit at a time: its pencils stay, inert, so focus can go back to the one that opened it.
    if (this.overlaid()) {
      return;
    }
    // Where focus goes once it closes: back to what opened it, unless that is gone.
    let focusAfter: string | null = null;
    const opener = this.page.activeElement as HTMLElement | null;
    const data: PositionDialogData = {
      number,
      watch: (dirty) => this.position.update((open) => open && { ...open, dirty }),
      standing:
        number === null
          ? { description: '', quantity: '', unit: '', unitPrice: '', discount: '', rate: '' }
          : positionTexts(invoice, index),
      amount,
      gross: invoice.values.find((value) => value.field === 'amountsAre')?.value === 'GROSS',
      currency: currencyOf(invoice),
      locale: this.locale,
      account: this.accountData(invoice, index),
      save: async (parts, choice, why) => {
        const values = Object.fromEntries(
          Object.entries(parts).map(([part, text]) => [`positions[${index}].${part}`, text ?? '']),
        );
        if (Object.keys(values).length === 0 && !choice) {
          this.toast().say($localize`Nothing has changed, so nothing was saved.`);
          return true;
        }
        this.saving.set(true);
        // The values first: the account is chosen for the position as it then says (ADR 0053).
        let outcome: Awaited<ReturnType<InvoiceWindow['send']>> = 'saved';
        if (Object.keys(values).length > 0) {
          outcome = await this.send(this.api.changeInvoiceValues(invoice.id, { values, ...why }));
        }
        const valuesSaved = outcome === 'saved' && Object.keys(values).length > 0;
        if (outcome === 'saved' && choice && !this.destroyRef.destroyed) {
          outcome = await this.send(
            this.api.choosePositionAccount(invoice.id, index, { ...choice, ...why }),
          );
          // The position's values stand: said, so trying again is for the account alone.
          if (valuesSaved && outcome !== 'saved' && !outcome.ends) {
            outcome = {
              ...outcome,
              text: $localize`The position is saved, but not its account: ${outcome.text}:reason:`,
            };
          }
        }
        this.saving.set(false);
        if (this.destroyRef.destroyed) {
          return true;
        }
        if (outcome === 'saved') {
          this.announce(
            number === null ? $localize`The position is added.` : $localize`The position is saved.`,
          );
          return true;
        }
        if (outcome.ends) {
          // The buttons that opened the dialog go: focus goes where save() takes it for a group.
          this.toast().say(outcome.text);
          if (outcome.checked) {
            await this.refresh(invoice.id);
          }
          focusAfter = outcome.checked ? '#check' : '#tab-positions';
          return true;
        }
        return outcome.text;
      },
    };
    // What a dialog of its own would give it: its data, and a way to close.
    const close = () => {
      // Once, as a dialog's ref: a save that ends after Esc or Cancel closes nothing again.
      if (this.position()?.close !== close || this.destroyRef.destroyed) {
        return;
      }
      this.position.set(null);
      if (focusAfter) {
        this.focusSelector(focusAfter);
        return;
      }
      // Once drawn: until then the column around the opener is inert, and refuses focus.
      afterNextRender(() => (opener?.isConnected ? opener.focus() : this.focusPositions()), {
        injector: this.injector,
      });
    };
    this.position.set({
      number,
      close,
      injector: Injector.create({
        providers: [
          { provide: DIALOG_DATA, useValue: data },
          { provide: DialogRef, useValue: { close } },
        ],
        parent: this.injector,
      }),
    });
    this.focusSelector('#position-panel [data-initial-focus]');
  }

  /**
   * Sends a change of values; the invoice comes back judged again (ADR 0045) and is shown. If it was
   * not saved, what to say, and whether the change ends: rights gone, or the invoice checked by
   * someone else meanwhile, where trying again can only fail again.
   *
   */
  private async send(
    request: Observable<InvoiceDetail>,
  ): Promise<'saved' | { text: string; ends: boolean; checked?: boolean }> {
    try {
      const saved = await firstValueFrom(request);
      if (!this.destroyRef.destroyed) {
        this.show(saved);
        this.changed.set(true);
      }
      return 'saved';
    } catch (error) {
      const failure = apiFailure(error);
      const rejected = (status: number) => failure.kind === 'rejected' && failure.status === status;
      if (rejected(HttpStatusCode.Forbidden)) {
        // Rights come with the list of organizations: loaded again, the edit buttons go.
        await this.organizations.selectAny().catch(() => undefined);
        return {
          text: $localize`You may no longer change invoices in this organization.`,
          ends: true,
        };
      }
      if (rejected(HttpStatusCode.BadRequest)) {
        // Trying again cannot help: the invoice was read anew meanwhile, and a field is gone.
        return {
          text: $localize`This change cannot be saved: close the invoice and open it again.`,
          ends: false,
        };
      }
      if (rejected(HttpStatusCode.Conflict)) {
        // Checked by someone else meanwhile: read-only now, read again; what was typed is said to be
        // lost rather than kept in a form that cannot save it.
        return {
          text: $localize`Someone else marked the invoice as checked meanwhile, so the changes were not saved.`,
          ends: true,
          checked: true,
        };
      }
      if (rejected(HttpStatusCode.NotFound)) {
        return {
          text: $localize`The invoice is gone meanwhile, or its document was put in the trash.`,
          ends: false,
        };
      }
      if (rejected(HttpStatusCode.UnprocessableEntity)) {
        // The chart in use changed meanwhile: the account is gone from it, or marked as not used.
        return {
          text: $localize`Your chart of accounts has no such account to use: please choose another.`,
          ends: false,
        };
      }
      return {
        text:
          failure.kind === 'rate-limited'
            ? apiFailureMessage(failure)
            : $localize`The changes could not be saved. Please try again in a few minutes.`,
        ends: false,
      };
    }
  }

  /**
   * Checks the invoice, or takes the check back (ADR 0046). The button stays where it is with its
   * other name, so focus stays on it.
   */
  protected async toggleCheck(): Promise<void> {
    const invoice = this.invoice();
    if (!invoice || this.checking()) {
      return;
    }
    const checking = invoice.checked == null;
    // Said beside the button already; a click says it again, to a screen reader too.
    const block = this.checkBlock();
    if (checking && block) {
      this.failCheck(block);
      return;
    }
    this.checking.set(true);
    this.checkFailure.set(null);
    try {
      const answer = await firstValueFrom(
        checking ? this.api.checkInvoice(invoice.id) : this.api.withdrawInvoiceCheck(invoice.id),
      );
      if (this.destroyRef.destroyed) {
        return;
      }
      this.show(answer);
      this.changed.set(true);
      this.announce(
        checking
          ? $localize`The invoice is marked as checked. It can no longer be changed.`
          : $localize`The check is taken back. The invoice can be changed again.`,
      );
    } catch (error) {
      if (this.destroyRef.destroyed) {
        return;
      }
      const failure = apiFailure(error);
      const rejected = (status: number) => failure.kind === 'rejected' && failure.status === status;
      if (rejected(HttpStatusCode.Forbidden)) {
        // Rights come with the list of organizations: loaded again, the bar goes, with the button in
        // focus: focus goes to the tab shown instead of falling back to the page.
        await this.organizations.selectAny().catch(() => undefined);
        if (!this.destroyRef.destroyed) {
          this.toast().say($localize`You may no longer check invoices in this organization.`);
          this.focusSelector(`#tab-${this.tab()}`);
        }
      } else if (rejected(HttpStatusCode.UnprocessableEntity)) {
        // A doubt arose or an account changed meanwhile, as an assignment ended: shown as it now is,
        // and said which holds it, as the refusal names it.
        const doubt =
          error instanceof HttpErrorResponse && error.error?.type === OPEN_DOUBTS_PROBLEM;
        await this.refresh(invoice.id);
        if (this.destroyRef.destroyed) {
          return;
        }
        this.failCheck(
          doubt
            ? $localize`A doubt holds the invoice: correct it or analyse it anyway first. The invoice shows it as it is now.`
            : $localize`A position's account needs your check first. The invoice shows it as it is now.`,
        );
      } else if (rejected(HttpStatusCode.Conflict)) {
        // Someone else checked it or took the check back meanwhile: shown as it now is.
        this.failCheck(
          $localize`Someone else changed the check meanwhile. The invoice shows it as it is now.`,
        );
        await this.refresh(invoice.id);
      } else if (rejected(HttpStatusCode.NotFound)) {
        this.failCheck(
          $localize`The invoice is gone meanwhile, or its document was put in the trash.`,
        );
      } else {
        this.failCheck(
          failure.kind === 'rate-limited'
            ? apiFailureMessage(failure)
            : $localize`The check could not be saved. Please try again in a few minutes.`,
        );
      }
    } finally {
      this.checking.set(false);
    }
  }

  /** Shows the invoice an answer gave; a poll read before it is then out of date. */
  private show(invoice: InvoiceDetail): void {
    this.answers++;
    this.invoice.set(invoice);
  }

  /**
   * Reads the invoice again while its accounts are being chosen. Dropped when another answer came
   * meanwhile, as a save's, which is newer; asked again after one that failed, as the run may still
   * end.
   */
  private async poll(id: string): Promise<void> {
    const before = this.answers;
    try {
      const invoice = await firstValueFrom(this.api.getInvoice(id));
      if (this.destroyRef.destroyed || before !== this.answers) {
        return;
      }
      this.show(invoice);
      return;
    } catch {
      // A failure now and then is no reason to stop: the next try may find the accounts.
    }
    if (!this.destroyRef.destroyed) {
      this.askAgain.update((count) => count + 1);
    }
  }

  /** The invoice as it now is, after an answer says it changed meanwhile. */
  private async refresh(id: string): Promise<void> {
    try {
      const invoice = await firstValueFrom(this.api.getInvoice(id));
      if (!this.destroyRef.destroyed) {
        this.show(invoice);
        this.changed.set(true);
      }
    } catch {
      // The failure that led here is said already; the window keeps what it showed.
    }
  }

  private failCheck(text: string): void {
    this.checkFailure.set(null);
    afterNextRender(() => this.checkFailure.set(text), { injector: this.injector });
  }

  /** Back on the group's Edit button, or on its heading once the right to edit is gone. */
  private focusGroup(group: ValueGroup['key']): void {
    afterNextRender(
      () =>
        (
          this.page.getElementById(`edit-${group}`) ?? this.page.getElementById(`head-${group}`)
        )?.focus(),
      { injector: this.injector },
    );
  }

  /** On the button that adds a position, or on the tab once it is gone. */
  private focusPositions(): void {
    afterNextRender(
      () =>
        (
          this.page.getElementById('add-position') ?? this.page.getElementById('tab-positions')
        )?.focus(),
      { injector: this.injector },
    );
  }

  private fail(text: string): void {
    this.saveFailure.set(null);
    afterNextRender(() => this.saveFailure.set(text), { injector: this.injector });
  }

  /** Said again, also when the same words were said before: emptied first, then set. */
  private announce(text: string): void {
    this.located.set('');
    afterNextRender(() => this.located.set(text), { injector: this.injector });
  }

  private focusSelector(selector: string): void {
    focusOnceDrawn(this.page, selector, this.injector);
  }

  constructor() {
    // On the head itself, before its buttons' own handlers: see guardHead.
    effect((onCleanup) => {
      const head = this.headBar()?.nativeElement;
      if (!head) {
        return;
      }
      head.addEventListener('click', this.guardHead, true);
      head.addEventListener('keydown', this.guardHead, true);
      onCleanup(() => {
        head.removeEventListener('click', this.guardHead, true);
        head.removeEventListener('keydown', this.guardHead, true);
      });
    });
    // Narrowed below md while editing, by zoom or by turning: the pages turn inert, so focus in them
    // goes into the dialog instead of falling back to the page.
    effect(() => {
      if (this.phone() && this.overlaid()) {
        untracked(() => {
          const active = this.page.activeElement;
          if (!active?.closest('#edit-dialog, #position-panel')) {
            this.focusSelector('#edit-dialog [data-field], #position-panel [data-initial-focus]');
          }
        });
      }
    });
    // Typed values are not lost to a click beside the window: the edit is left through its dialog.
    effect(() => (this.ref.disableClose = this.overlaid()));
    // The tab stays where the invoice opened, or where the person went: an invoice read again, after
    // a save or while the accounts are chosen, does not move the column under them.
    effect(() => {
      if (this.invoice() && untracked(this.chosenTab) === null) {
        this.chosenTab.set(untracked(this.tab));
        this.chosenSide.set(untracked(this.side));
      }
    });
    // Said once the accounts are chosen, or could not be, while the window is open: the line that
    // said they are being chosen goes, and a screen reader hears what came instead.
    let assignment: InvoiceDetail['accountAssignment'] | undefined;
    effect(() => {
      const now = this.invoice()?.accountAssignment;
      if (assignment === 'RUNNING' && now === 'DONE') {
        untracked(() =>
          this.announce(
            this.checkBlock() ?? $localize`The accounts are chosen. The invoice can be checked.`,
          ),
        );
      } else if (assignment === 'RUNNING' && now === 'FAILED') {
        untracked(() =>
          this.announce(
            $localize`No accounts could be proposed for the positions. Please choose them under Edit.`,
          ),
        );
      }
      assignment = now;
    });
    // While the accounts are chosen, the window asks again now and then, as the inbox does for a
    // document being read: they show once the assignment ends.
    effect((onCleanup) => {
      const invoice = this.invoice();
      if (invoice?.accountAssignment !== 'RUNNING') {
        return;
      }
      this.askAgain();
      const timer = setTimeout(() => {
        // Not over a change under way: its answer is newer than what this would read.
        if (!this.saving() && !this.checking()) {
          void this.poll(invoice.id);
        } else {
          this.askAgain.update((count) => count + 1);
        }
      }, ASK_AGAIN_MS);
      onCleanup(() => clearTimeout(timer));
    });
    // The chart's names once there are accounts to name, also when they come with an assignment
    // that ends while the window is open; asked once.
    let chartAsked = false;
    effect(() => {
      if (this.hasAccounts() && !chartAsked) {
        chartAsked = true;
        void this.loadChart();
      }
    });
    // The most the column may take follows the screen.
    const view = this.page.defaultView;
    const measure = () => this.screen.set(view?.innerWidth ?? 0);
    view?.addEventListener('resize', measure);
    this.destroyRef.onDestroy(() => view?.removeEventListener('resize', measure));
    void this.load();
    this.destroyRef.onDestroy(() => clearTimeout(this.focusTimer));
  }

  protected startResize(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    const aside = this.page.getElementById('invoice-values');
    if (!aside) {
      return;
    }
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    // Its right edge does not move while dragged: a layout read on every move would only cost.
    this.columnEnd = aside.getBoundingClientRect().right;
    this.resizing.set(true);
  }

  /** The column reaches from the pointer to the window's right edge. */
  protected resize(event: PointerEvent): void {
    if (this.resizing()) {
      this.chosenColumn.set(this.columnEnd - event.clientX);
    }
  }

  protected endResize(event: PointerEvent): void {
    if (!this.resizing()) {
      return;
    }
    this.resizing.set(false);
    (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
    this.chosenColumn.set(this.column());
    writeColumn(this.column());
  }

  /** ← widens the column, as the splitter moves left; → narrows it; Home and End to the limits. */
  protected resizeKey(event: KeyboardEvent): void {
    const to =
      event.key === 'ArrowLeft'
        ? this.column() + COLUMN_STEP
        : event.key === 'ArrowRight'
          ? this.column() - COLUMN_STEP
          : event.key === 'Home'
            ? this.columnMin()
            : event.key === 'End'
              ? this.columnMax()
              : null;
    if (to === null) {
      return;
    }
    event.preventDefault();
    this.chosenColumn.set(Math.min(this.columnMax(), Math.max(this.columnMin(), to)));
    writeColumn(this.column());
  }

  /** A click keeps a value's place marked; a second one lets it go. On a phone, a tap. */
  protected hold(row: ValueRow): void {
    const release = this.held() === row.key;
    this.held.set(release ? null : row.key);
    // A tap counts as pointing at the row too, and no pointer leaves it after: let that go as well.
    if (release && this.hot() === row.key) {
      this.hot.set(null);
    }
  }

  /** Scrolls the document to the value's place and marks it strongly for a moment; says why if it has none. */
  protected locate(row: ValueRow): void {
    if (this.fileFailure() || this.unshowable()) {
      this.toast().say(
        $localize`The document cannot be shown here, so nothing can be marked on it.`,
      );
      return;
    }
    if (row.places.length === 0) {
      this.toast().say(row.placeless ?? '');
      return;
    }
    this.held.set(row.key);
    this.focused.set(row.key);
    const pages = [...new Set(row.places.map((place) => place.page))].join(', ');
    this.located.set($localize`Marked on page ${pages}:page:.`);
    clearTimeout(this.focusTimer);
    this.focusTimer = setTimeout(() => this.focused.set(null), 1400);
  }

  protected selectTab(tab: Tab): void {
    this.chosenTab.set(tab);
  }

  /** Arrows move between the tabs, as a tab list does; Home and End to the first and the last. */
  protected tabKey(event: KeyboardEvent): void {
    const keys = this.tabs().map((each) => each.key);
    const at = keys.indexOf(this.tab());
    const to =
      event.key === 'ArrowRight'
        ? (at + 1) % keys.length
        : event.key === 'ArrowLeft'
          ? (at - 1 + keys.length) % keys.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? keys.length - 1
              : -1;
    if (to < 0) {
      return;
    }
    event.preventDefault();
    this.selectTab(keys[to]);
    this.focusSelector(`#tab-${keys[to]}`);
  }

  /** To a value to check: its tab and side shown, and focus moves to it, so it is read out. */
  protected goTo(group: ValueGroup, row: ValueRow): void {
    if (group.key === 'positions') {
      this.chosenTab.set('positions');
      // Every position, so the one gone to is there, whatever its account.
      this.filter.set('all');
      this.held.set(row.key);
    } else {
      this.chosenTab.set('values');
      this.chosenSide.set(sideOf(group));
    }
    afterNextRender(
      () => {
        const target = this.page.getElementById(`value-${row.key}`);
        // A position's card and their sum take focus on their button; a value's line takes it itself.
        (target?.querySelector<HTMLElement>(':scope > button') ?? target)?.focus();
        target?.scrollIntoView?.({ block: 'nearest' });
      },
      { injector: this.injector },
    );
  }

  protected explain(): Promise<void> {
    return this.dialogs.inform($localize`What the marks mean`, this.marks(), this.destroyRef);
  }

  protected retry(): void {
    this.failure.set(null);
    // The button goes with the failure: focus waits on the window's title, then moves on.
    this.page.getElementById('invoice-window-title')?.setAttribute('tabindex', '-1');
    this.page.getElementById('invoice-window-title')?.focus();
    void this.load().then(() => {
      if (this.failure() && !this.destroyRef.destroyed) {
        afterNextRender(() => this.page.getElementById('invoice-retry')?.focus(), {
          injector: this.injector,
        });
      }
    });
  }

  /**
   * Whether the invoice may go to the trash with its document: by a member who may edit documents,
   * not once it is checked (ADR 0046: its document stays until the check is taken back), and not
   * from full screen, which shows the pages alone.
   */
  protected readonly discardable = computed(
    () => this.canEdit() && !this.checked() && !this.pages.full(),
  );

  /** An invoice not checked, whose reading has no stopping doubt: its accounts can be assigned again. */
  protected readonly assignable = computed(
    () => this.canEdit() && !this.checked() && this.invoice()?.status === 'ANALYSED',
  );
  protected readonly assigning = signal(false);

  protected onMenu(value: string): void {
    if (value === 'download') {
      void this.download();
    } else if (value === 'assign') {
      void this.assignAgain();
    } else if (value === 'discard') {
      void this.discard();
    }
  }

  /**
   * Assigns the invoice's accounts again, as after a changed setting (#538); the accounts a person
   * chose stay. The window shows the run as any other and reads the accounts when it ends.
   */
  protected async assignAgain(): Promise<void> {
    const invoice = this.invoice();
    if (!invoice || this.assigning()) {
      return;
    }
    this.assigning.set(true);
    try {
      await firstValueFrom(this.analysis.assignAccounts(invoice.documentId));
      if (this.destroyRef.destroyed) {
        return;
      }
      this.toast().say(
        $localize`The accounts are being assigned again. Accounts you chose yourself stay.`,
      );
      await this.refresh(invoice.id);
    } catch (error) {
      if (this.destroyRef.destroyed) {
        return;
      }
      const failure = apiFailure(error);
      const rejected = (status: number) => failure.kind === 'rejected' && failure.status === status;
      // TODO(#39): tell the conflicts apart by their stable error codes once the API sends them.
      const detail = error instanceof HttpErrorResponse ? problemDetail(error) : undefined;
      if (
        rejected(HttpStatusCode.NotFound) ||
        (rejected(HttpStatusCode.Conflict) && detail === IN_TRASH)
      ) {
        // Gone, or in the trash with its document: nothing is left here to assign.
        this.changed.set(true);
        this.gone.set(true);
        this.invoice.set(null);
        this.failure.set(
          rejected(HttpStatusCode.NotFound)
            ? $localize`This invoice no longer exists, or its document is in the trash.`
            : $localize`Someone else put the document in the trash meanwhile, with its invoice.`,
        );
        this.focusSelector('#invoice-window-close');
      } else if (rejected(HttpStatusCode.Conflict)) {
        // Checked, or given a doubt, by someone else meanwhile: shown as it now is.
        this.toast().say(
          $localize`The invoice was checked meanwhile, or its reading has a doubt: its accounts stay.`,
        );
        await this.refresh(invoice.id);
      } else {
        this.toast().say(apiFailureMessage(failure));
      }
    } finally {
      this.assigning.set(false);
    }
    // Focus stays where the menu left it, on its button, or wherever the person went meanwhile.
  }

  /**
   * Puts the invoice's document in the trash, and the invoice with it, after asking; the window
   * closes and the list that opened it reads again. Restored from the trash, both come back.
   */
  protected async discard(): Promise<void> {
    const invoice = this.invoice();
    if (!invoice) {
      return;
    }
    const discarding = await this.dialogs.confirm({
      title: $localize`Put the invoice and its document in the trash?`,
      text: $localize`The document “${invoice.fileName}:fileName:” and the invoice read from it go to the trash. You can restore them there.`,
      action: $localize`Put in the trash`,
    });
    if (!discarding || this.destroyRef.destroyed) {
      return;
    }
    try {
      const discarded = await firstValueFrom(this.documents.discardDocument(invoice.documentId));
      if (!this.destroyRef.destroyed) {
        this.changed.set(true);
        this.ref.close({ discarded });
      }
    } catch (error) {
      if (this.destroyRef.destroyed) {
        return;
      }
      const failure = apiFailure(error);
      const rejected = (status: number) => failure.kind === 'rejected' && failure.status === status;
      // TODO(#39): tell the conflicts apart by their stable error codes once the API sends them.
      const detail = error instanceof HttpErrorResponse ? problemDetail(error) : undefined;
      if (
        rejected(HttpStatusCode.NotFound) ||
        (rejected(HttpStatusCode.Conflict) && detail === DISCARDED)
      ) {
        // In the trash already, or gone: nothing is left here to look at or decide on. The list
        // that opened the window reads again once it closes.
        this.changed.set(true);
        this.gone.set(true);
        this.invoice.set(null);
        this.failure.set(
          rejected(HttpStatusCode.NotFound)
            ? $localize`This invoice no longer exists, or its document is in the trash.`
            : $localize`Someone else put the document in the trash meanwhile, with its invoice.`,
        );
        // The menu went with the invoice: focus waits on the window's close button.
        this.focusSelector('#invoice-window-close');
        return;
      }
      if (rejected(HttpStatusCode.Conflict)) {
        // Checked by someone else meanwhile, and its document stays (ADR 0046); or changed by
        // someone else in the same moment: either way shown as it now is.
        this.toast().say(
          detail === INVOICE_CHECKED
            ? $localize`Someone else marked the invoice as checked meanwhile, so it stays with its document.`
            : $localize`Someone else changed the document meanwhile. The invoice shows it as it is now.`,
        );
        await this.refresh(invoice.id);
      } else {
        this.toast().say(apiFailureMessage(failure));
      }
      this.focusSelector('#invoice-menu');
    }
  }

  /** The file shown is the original as it was uploaded; it is fetched again only if it could not be. */
  protected async download(): Promise<void> {
    const invoice = this.invoice();
    if (!invoice || this.downloading()) {
      return;
    }
    this.downloading.set(true);
    this.downloadFailure.set(null);
    await this.fileLoaded;
    const shown = this.response();
    if (this.destroyRef.destroyed) {
      return;
    }
    if (shown) {
      saveDownload(this.page, shown, invoice.fileName);
      this.downloading.set(false);
      return;
    }
    try {
      const response = await firstValueFrom(
        this.documents.downloadDocument(invoice.documentId, 'response'),
      );
      if (!this.destroyRef.destroyed) {
        saveDownload(this.page, response, invoice.fileName);
      }
    } catch (error) {
      if (!this.destroyRef.destroyed) {
        this.downloadFailure.set(apiFailureMessage(apiFailure(error)));
      }
    } finally {
      if (!this.destroyRef.destroyed) {
        this.downloading.set(false);
      }
    }
  }

  private async load(): Promise<void> {
    try {
      const invoice = await firstValueFrom(this.api.getInvoice(this.summary.id));
      if (this.destroyRef.destroyed) {
        return;
      }
      this.show(invoice);
      this.fileLoaded = this.loadFile(invoice.documentId);
    } catch (error) {
      if (this.destroyRef.destroyed) {
        return;
      }
      const failure = apiFailure(error);
      const gone = failure.kind === 'rejected' && failure.status === HttpStatusCode.NotFound;
      const forbidden = failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden;
      if (forbidden) {
        // Rights come with the list of organizations: loaded again, the navigation follows them.
        await this.organizations.selectAny().catch(() => undefined);
        if (this.destroyRef.destroyed) {
          return;
        }
      }
      this.gone.set(gone || forbidden);
      this.failure.set(
        gone
          ? $localize`This invoice no longer exists, or its document is in the trash.`
          : forbidden
            ? $localize`You may no longer see invoices in this organization.`
            : failure.kind === 'rate-limited'
              ? apiFailureMessage(failure)
              : $localize`The invoice could not be loaded. Please try again in a few minutes.`,
      );
    }
  }

  private async loadChart(): Promise<void> {
    try {
      const inUse = await firstValueFrom(this.settings.readChart());
      const accounts = await firstValueFrom(
        inUse.copy
          ? this.charts.readCopyAccounts(inUse.copy.id)
          : this.charts.readStandardAccounts(inUse.chart ?? 'SKR03'),
      );
      if (!this.destroyRef.destroyed) {
        this.chart.set(new Map(accounts.map((account) => [account.number, account])));
      }
    } catch {
      // The names are a help: without them the numbers stand alone, and "Bearbeiten" offers the
      // analysis's proposals and a number typed in.
    }
  }

  private async loadFile(documentId: string): Promise<void> {
    try {
      const response = await firstValueFrom(
        this.documents.downloadDocument(documentId, 'response'),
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
}
