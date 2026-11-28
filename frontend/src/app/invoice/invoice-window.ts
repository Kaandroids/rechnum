import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { DATE_PIPE_DEFAULT_OPTIONS, DOCUMENT, formatDate } from '@angular/common';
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
  TemplateRef,
  untracked,
  viewChild,
} from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';
import {
  ChartAccount,
  ChartsService,
  DocumentsService,
  InvoiceDetail,
  InvoicesService,
  InvoiceSummary,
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
  ROUND_OVERLAY,
  ROUND_OVERLAY_PANE,
  UiAlert,
  UiButton,
  UiDialogs,
  UiIcon,
  UiFormField,
  UiInput,
  UiSelect,
  UiStatus,
  UiToast,
  UiTooltip,
} from '../ui';
import { FOCUS_OUTLINE, FOCUS_OUTLINE_INSET, focusOnceDrawn } from '../ui/focus';
import { calendarDay, kindLabel } from './invoice-format';
import { currencyOf } from './invoice-amounts';
import { nextPosition, POSITION_PARTS, positionTexts } from './invoice-positions';
import { PositionDialog, PositionDialogData } from './position-dialog';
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
  editFields,
  reasonLabel,
  ValueGroup,
  valueGroups,
  ValueRow,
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
 * Opens an invoice in its window, from wherever it is listed. Focus goes into the window and comes
 * back to what opened it; Esc and a click outside close it.
 */
export function openInvoiceWindow(
  dialog: Dialog,
  invoice: InvoiceOpening,
): DialogRef<void, InvoiceWindow> {
  return dialog.open<void, InvoiceWindowData, InvoiceWindow>(InvoiceWindow, {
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

// The common reasons, in the order the design canvas shows them; the last asks for the person's words.
const REASONS: ValueChange.ReasonEnum[] = [
  'WRONGLY_READ',
  'INCOMPLETELY_READ',
  'CLARIFIED_WITH_SENDER',
  'OWN_ENTRY_CORRECTED',
  'OTHER',
];

/** The parts of the right column (design 4B). */
type Tab = 'check' | 'values' | 'positions' | 'history';

/** How long the window waits before it asks again while the accounts are being chosen. */
const ASK_AGAIN_MS = 3000;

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
    PageToolbar,
    PdfPages,
    UiAlert,
    UiButton,
    UiFormField,
    UiIcon,
    UiInput,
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
    // On a phone the bar of an edit sticks to the bottom: what is focused is scrolled clear of it.
    // Room under a focused control for the bar that sticks to the bottom on a phone.
    '[class.max-md:scroll-pb-32]': 'editing() !== null || canEdit()',
    '[class]':
      "pages.full() ? 'h-dvh w-screen' : 'w-320 max-w-[calc(100vw-1.5rem)] h-[calc(100dvh-1.5rem)] ' + round",
  },
  template: `
    <div class="flex items-start gap-2 border-b border-subtle py-3.5 pr-3 pl-5">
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
          <!-- In the head, not in the bar: everyone sees who checked it, and the bar stays one line
               as tall as the row under the pages, so their lines meet. On a phone it stands over
               the values instead: a taller head would push the bar at the bottom out of sight. -->
          @if (checkedNote(); as note) {
            <span class="max-md:hidden">· {{ note }}</span>
          }
        </div>
      </div>
      @if (invoice()) {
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
        (click)="ref.close()"
      >
        <ui-icon name="close" />
      </button>
    </div>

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
        >
          @if (!fileFailure()) {
            <app-page-toolbar [pages]="pages" [sticky]="false" />
          }
          <div
            #region
            tabindex="0"
            role="region"
            aria-label="Pages"
            i18n-aria-label
            class="min-h-0 flex-1 overflow-auto p-5 max-md:h-[min(26rem,70dvh)] max-md:flex-none"
            [class]="regionOutline"
            (keydown)="pages.key($event)"
            (wheel)="pages.wheel($event)"
          >
            <div
              #content
              class="mx-auto w-full"
              [class.max-w-160]="pages.zoom() === null && !pages.full()"
              [class.max-w-240]="pages.zoom() === null && pages.full()"
            >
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
          <div
            class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-subtle bg-surface px-5 py-2.5 text-sm text-muted"
          >
            <span class="min-w-0 wrap-anywhere">{{ invoice.fileName }}</span>
            <button
              uiButton="text"
              size="small"
              type="button"
              [attr.aria-disabled]="downloading() || null"
              (click)="download()"
            >
              <ui-icon name="download" [size]="16" />
              <ng-container i18n>Download the original</ng-container>
            </button>
            <!-- There from the start, so a failed download is read out. -->
            <p aria-live="polite" class="basis-full text-danger-ink empty:hidden">
              {{ downloadFailure() }}
            </p>
          </div>
        </section>

        @if (!pages.full()) {
          <aside
            aria-label="Recognised values"
            i18n-aria-label
            class="flex min-h-0 min-w-0 flex-col border-subtle md:w-104 md:shrink-0 md:border-l"
          >
            <div class="@container flex min-h-0 flex-1 flex-col gap-3 p-5 md:overflow-y-auto">
              <h3 class="sr-only" i18n>Values</h3>
              <!-- What to check first, then the values, the positions and what people did (design 4B). -->
              <div
                role="tablist"
                aria-label="Parts of the invoice"
                i18n-aria-label
                class="sticky -top-5 z-10 -mx-5 -mt-5 flex shrink-0 gap-1 overflow-x-auto border-b border-subtle bg-surface px-3"
              >
                @for (each of tabs(); track each.key) {
                  <button
                    type="button"
                    role="tab"
                    [id]="'tab-' + each.key"
                    [attr.aria-selected]="tab() === each.key"
                    [attr.aria-controls]="tab() === each.key ? 'panel-' + each.key : null"
                    [attr.aria-disabled]="editing() !== null && tab() !== each.key ? true : null"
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
                    @if (each.count !== null) {
                      <span
                        class="font-mono text-xs"
                        [class.text-attention-ink]="each.key === 'check'"
                      >
                        @if (each.key === 'check') {
                          <span aria-hidden="true" class="text-attention-mark">◆</span>
                        }
                        {{ each.count }}
                      </span>
                    }
                  </button>
                }
              </div>
              <div
                role="tabpanel"
                [id]="'panel-' + tab()"
                [attr.aria-labelledby]="'tab-' + tab()"
                class="flex flex-col gap-3"
              >
                <!-- On a phone the head leaves it out: said here, over every tab. -->
                @if (checkedNote(); as note) {
                  <p class="text-sm text-muted md:hidden">{{ note }}</p>
                }
                @if (tab() === 'check') {
                  @if (lowAverage()) {
                    <ui-alert tone="attention">{{ lowAverage() }}</ui-alert>
                  }
                  @if (toCheck().length > 0) {
                    <ul class="flex flex-col gap-2">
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
                              item.row.label
                            }}</span>
                            @for (doubt of item.row.doubts; track $index) {
                              <span class="text-xs font-semibold text-attention-ink">{{
                                doubt
                              }}</span>
                            }
                          </button>
                        </li>
                      }
                    </ul>
                  } @else if (!lowAverage()) {
                    <p
                      class="flex items-start gap-2 rounded-md border border-success-line bg-success-surface px-3 py-2.5 text-sm font-semibold text-success-ink"
                    >
                      <span aria-hidden="true">✓</span>
                      @if (checked()) {
                        <ng-container i18n>The invoice is checked.</ng-container>
                      } @else {
                        <ng-container i18n
                          >Nothing open. You can mark the invoice as checked.</ng-container
                        >
                      }
                    </p>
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
                } @else {
                  <!-- Its own height, not shrunk to the column's: the column scrolls instead of cutting it off. -->
                  <div class="shrink-0 overflow-hidden rounded-lg border border-subtle">
                    @for (group of shownGroups(); track group.key) {
                      <div class="border-subtle not-first:border-t">
                        <div class="flex items-stretch bg-ground">
                          <h4 class="min-w-0 flex-1">
                            <button
                              type="button"
                              [id]="'head-' + group.key"
                              class="flex w-full cursor-pointer items-center gap-2 bg-ground px-3.5 py-2.5 text-left font-mono text-xs tracking-wider text-muted uppercase hover:bg-subtle hover:text-ink"
                              [class]="insetOutline"
                              [attr.aria-expanded]="isOpen(group)"
                              [attr.aria-controls]="'group-' + group.key"
                              (click)="toggle(group)"
                              (mouseenter)="hot.set('group:' + group.key)"
                              (mouseleave)="hot.set(null)"
                              (focus)="hot.set('group:' + group.key)"
                              (blur)="hot.set(null)"
                            >
                              <ui-icon
                                name="expand"
                                [size]="14"
                                class="shrink-0 transition-transform motion-reduce:transition-none"
                                [class.-rotate-90]="!isOpen(group)"
                              />
                              <span class="flex-1">{{ group.label }}</span>
                              @if (group.doubts > 0) {
                                <!-- The number in the ink of the tone: the mark's orange is for shapes, not small text. -->
                                <span
                                  class="font-sans text-xs font-extrabold tracking-normal text-attention-ink normal-case"
                                >
                                  <span aria-hidden="true"
                                    ><span class="text-attention-mark">◆</span>
                                    {{ group.doubts }}</span
                                  >
                                  <span class="sr-only" i18n>{{ group.doubts }} to check</span>
                                </span>
                              }
                            </button>
                          </h4>
                          @if (
                            canEdit() &&
                            group.key !== 'document' &&
                            group.key !== 'positions' &&
                            !editing() &&
                            !checked() &&
                            !checking()
                          ) {
                            <button
                              uiButton="icon"
                              size="small"
                              type="button"
                              class="mr-1.5 self-center"
                              [id]="'edit-' + group.key"
                              [attr.aria-label]="editLabel(group)"
                              [uiTooltip]="editLabel(group)"
                              (click)="startEdit(group)"
                            >
                              <ui-icon name="edit" [size]="16" />
                            </button>
                          } @else if (
                            canEdit() && group.key === 'positions' && mayChangePositions()
                          ) {
                            <!-- A position the analysis did not read: added in a dialog (design canvas
                             version 177). -->
                            <button
                              uiButton="icon"
                              size="small"
                              type="button"
                              class="mr-1.5 self-center"
                              id="add-position"
                              aria-label="Add a position"
                              i18n-aria-label
                              uiTooltip="Add a position"
                              i18n-uiTooltip
                              (click)="addPosition()"
                            >
                              <ui-icon name="add" [size]="16" />
                            </button>
                          }
                        </div>
                        @if (editing() !== group.key && note(group); as note) {
                          <p
                            class="border-t border-subtle bg-ground px-3.5 py-2 text-xs text-muted"
                          >
                            <span aria-hidden="true" class="font-extrabold text-accent">✎</span>
                            {{ note }}
                          </p>
                        }
                        @if (editing() === group.key) {
                          <!-- Each field on its own, numbered as its place on the page is; the reason
                           under them. Saved from the bar at the bottom of the column. -->
                          <form
                            [id]="'group-' + group.key"
                            class="flex flex-col gap-4 border-t border-subtle px-3.5 py-3.5"
                            [attr.aria-label]="formLabel(group)"
                            (submit)="$event.preventDefault(); save()"
                            (keydown.escape)="escape($event)"
                          >
                            @for (field of fieldsInEdit(); track field.field) {
                              <div class="relative">
                                <ui-form-field [label]="field.label">
                                  @if (field.options) {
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
                                          [selected]="
                                            (draft()[field.field] ?? field.text) === option.value
                                          "
                                        >
                                          {{ option.label }}
                                        </option>
                                      }
                                    </select>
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
                                @if (badges().get(field.field); as number) {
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
                            }
                            <ui-form-field
                              label="Reason for the change (optional)"
                              i18n-label
                              hint="With “Other reason”, a field for your own words follows, at most 200 characters."
                              i18n-hint
                            >
                              <select uiSelect (change)="pickReason($any($event.target).value)">
                                <option value="" [selected]="reason() === ''" i18n>
                                  No reason
                                </option>
                                @for (choice of reasons; track choice) {
                                  <option [value]="choice" [selected]="reason() === choice">
                                    {{ reasonLabel(choice) }}
                                  </option>
                                }
                              </select>
                            </ui-form-field>
                            @if (reason() === 'OTHER') {
                              <ui-form-field
                                label="In your own words"
                                i18n-label
                                [error]="reasonError()"
                              >
                                <input
                                  uiInput
                                  data-field="reason-words"
                                  maxlength="200"
                                  [value]="reasonWords()"
                                  (input)="reasonWords.set($any($event.target).value)"
                                />
                              </ui-form-field>
                            }
                          </form>
                        } @else if (isOpen(group) && group.key === 'positions') {
                          <!-- One line each, as on the document, with its account and booking key; a click
                           marks it there and opens what it charges for (design canvas version 191,
                           "Rechnung · Positionen und Konten"). -->
                          @if (group.rows.length === 0) {
                            <p class="border-t border-subtle px-3.5 py-2.5 text-sm text-muted" i18n>
                              The analysis read no positions.
                            </p>
                          }
                          @switch (invoice.accountAssignment) {
                            @case ('RUNNING') {
                              <p
                                role="status"
                                class="border-t border-subtle bg-info-surface px-3.5 py-2 text-sm font-semibold text-info-ink"
                                i18n
                              >
                                The accounts are being chosen…
                              </p>
                            }
                            @case ('WAITING') {
                              <p
                                class="border-t border-subtle bg-info-surface px-3.5 py-2 text-sm font-semibold text-info-ink"
                                i18n
                              >
                                The accounts are chosen once the values to check are cleared.
                              </p>
                            }
                            @case ('FAILED') {
                              <p
                                class="border-t border-danger-line bg-danger-surface px-3.5 py-2 text-sm font-semibold text-danger-ink"
                                i18n
                              >
                                No accounts could be proposed for the positions. Please choose them
                                under Edit.
                              </p>
                            }
                          }
                          @if (group.rows.length > 0 && hasAccounts()) {
                            <div
                              aria-hidden="true"
                              class="hidden items-center gap-2.5 border-t border-subtle py-1.5 pr-11 pl-3.5 font-mono text-xs tracking-wider text-muted uppercase @md:flex"
                            >
                              <span class="flex-1" i18n>Description</span>
                              <span class="w-11" i18n>Account</span>
                              <span class="w-8 text-center" i18n>Key</span>
                              <span i18n>Amount</span>
                            </div>
                          }
                          <ul [id]="'group-' + group.key">
                            @for (row of group.rows; track row.key) {
                              <li
                                [id]="'value-' + row.key"
                                class="border-t border-subtle"
                                [class.bg-attention-surface]="row.doubts.length > 0"
                                [class.shadow-[inset_3px_0_0_var(--color-attention-mark)]]="
                                  held() === row.key
                                "
                                (mouseenter)="hot.set(row.key)"
                                (mouseleave)="hot.set(null)"
                              >
                                <!-- As the other values: how sure and its mark after the amount, and the way to
                                 its place on the document beside them. -->
                                <div class="flex items-center gap-1 pr-3.5">
                                  <button
                                    type="button"
                                    class="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-2.5 pl-3.5 text-left hover:bg-subtle"
                                    [class]="insetOutline"
                                    [attr.aria-expanded]="held() === row.key"
                                    [attr.aria-controls]="'details-' + row.key"
                                    (focus)="hot.set(row.key)"
                                    (blur)="hot.set(null)"
                                    (click)="hold(row)"
                                    (dblclick)="locate(row)"
                                    (keydown.l)="locate(row)"
                                    [attr.aria-keyshortcuts]="row.places.length > 0 ? 'L' : null"
                                  >
                                    <span class="flex min-w-0 flex-1 flex-col">
                                      <span
                                        class="truncate text-sm"
                                        [class.font-semibold]="!row.computed"
                                        [class.text-muted]="row.computed"
                                        >{{ row.label }}</span
                                      >
                                      <!-- Narrow, the account and key under the description; wide, in columns. -->
                                      @if (row.account !== undefined) {
                                        <span class="font-mono text-xs text-muted @md:hidden">
                                          @if (row.account?.number; as number) {
                                            <span class="sr-only" i18n>Account</span> {{ number }}
                                          } @else {
                                            <span aria-hidden="true">–</span>
                                            <span class="sr-only" i18n>No account yet</span>
                                          }
                                          @if (row.account?.key; as key) {
                                            <span aria-hidden="true">·</span>
                                            <span class="sr-only" i18n>Booking key</span> {{ key }}
                                          }
                                        </span>
                                      }
                                    </span>
                                    @if (row.account !== undefined) {
                                      <span
                                        class="hidden w-11 shrink-0 font-mono text-sm font-medium @md:block"
                                      >
                                        @if (row.account?.number; as number) {
                                          <span class="sr-only" i18n>Account</span> {{ number }}
                                        } @else {
                                          <span aria-hidden="true" class="text-muted">–</span>
                                          <span class="sr-only" i18n>No account yet</span>
                                        }
                                      </span>
                                      <span
                                        class="hidden w-8 shrink-0 text-center font-mono text-xs text-muted @md:block"
                                      >
                                        @if (row.account?.key; as key) {
                                          <span class="sr-only" i18n>Booking key</span> {{ key }}
                                        }
                                      </span>
                                    } @else if (row.computed && hasAccounts()) {
                                      <span class="hidden w-21.5 shrink-0 @md:block"></span>
                                    }
                                    <span class="shrink-0 text-sm font-bold tabular-nums">
                                      @if (row.value === null) {
                                        <span class="font-normal text-muted italic" i18n
                                          >no amount</span
                                        >
                                      } @else {
                                        {{ row.value }}
                                      }
                                    </span>
                                    <span class="flex w-5 shrink-0 items-center justify-end">
                                      @if (row.doubts.length > 0) {
                                        <span
                                          class="text-sm font-extrabold text-attention-mark"
                                          aria-hidden="true"
                                          >◆</span
                                        >
                                        <span class="sr-only" i18n>Please check</span>
                                      } @else if (row.changed) {
                                        <span
                                          class="text-sm font-extrabold text-accent"
                                          aria-hidden="true"
                                          >✎</span
                                        >
                                        <span class="sr-only" i18n>Changed by hand</span>
                                      } @else if (row.computed) {
                                        <span
                                          class="text-sm font-extrabold text-muted"
                                          aria-hidden="true"
                                          >=</span
                                        >
                                      }
                                    </span>
                                  </button>
                                </div>
                                @if (held() === row.key) {
                                  @if (row.parts; as parts) {
                                    <!-- Each fact in a labelled box, as the account page shows its own
                                     (design canvas version 191). -->
                                    <div
                                      [id]="'details-' + row.key"
                                      class="flex flex-col gap-2.5 bg-ground px-3.5 pt-1 pb-3.5 text-sm"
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
                                      @if (row.doubts.length > 0) {
                                        <div
                                          class="flex gap-2 rounded-md border border-attention-line bg-attention-surface px-2.5 py-2 text-sm font-semibold text-attention-ink"
                                        >
                                          <span aria-hidden="true" class="text-attention-mark"
                                            >◆</span
                                          >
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
                                              <span
                                                class="block text-xs font-normal text-muted"
                                                i18n
                                                >discount {{ parts.discount }}</span
                                              >
                                            }
                                          </dd>
                                        </div>
                                        <div
                                          class="flex flex-col items-end gap-0.5 bg-surface px-2.5 py-2 text-right"
                                        >
                                          <dt
                                            class="font-mono text-xs tracking-wider text-muted uppercase"
                                          >
                                            {{ amountLabel() }}
                                          </dt>
                                          <dd
                                            class="text-base font-extrabold tabular-nums wrap-anywhere"
                                          >
                                            {{ row.value ?? '–' }}
                                          </dd>
                                        </div>
                                      </dl>
                                      @if (parts.computedHow) {
                                        <span class="text-xs text-muted">{{
                                          parts.computedHow
                                        }}</span>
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
                                            <div
                                              class="flex flex-col gap-0.5 bg-surface px-2.5 py-2"
                                            >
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
                                                      account.confidence <
                                                      (invoice.minimumThreshold ?? 0)
                                                    "
                                                    [class.bg-success-mark]="
                                                      account.confidence >=
                                                      (invoice.minimumThreshold ?? 0)
                                                    "
                                                    [style.width.%]="account.confidence"
                                                  ></span>
                                                </span>
                                              </dd>
                                            </div>
                                          }
                                        </dl>
                                      } @else if (
                                        row.account === null &&
                                        invoice.accountAssignment === 'RUNNING'
                                      ) {
                                        <span class="text-muted" i18n
                                          >The account is being chosen…</span
                                        >
                                      }
                                      <div class="flex flex-wrap items-center gap-2">
                                        @if (
                                          row.account?.description ||
                                          row.account?.candidates?.length
                                        ) {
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
                                        @if (!row.computed && canEdit() && mayChangePositions()) {
                                          <div class="ml-auto flex gap-2">
                                            <button
                                              uiButton="danger-secondary"
                                              size="small"
                                              type="button"
                                              [attr.aria-label]="positionLabel('remove', row)"
                                              (click)="removePosition(row)"
                                              i18n
                                            >
                                              Remove
                                            </button>
                                            <button
                                              uiButton="primary"
                                              size="small"
                                              type="button"
                                              [attr.aria-label]="positionLabel('edit', row)"
                                              (click)="editPosition(row)"
                                              i18n
                                            >
                                              Edit
                                            </button>
                                          </div>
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
                                                    <span
                                                      class="w-10 shrink-0 font-mono font-medium"
                                                      >{{ candidate.number }}</span
                                                    >
                                                    <span
                                                      class="flex min-w-0 flex-1 flex-col font-semibold"
                                                    >
                                                      <span class="wrap-anywhere">{{
                                                        candidate.name ?? ''
                                                      }}</span>
                                                      @if (candidate.earlier) {
                                                        <span
                                                          class="text-xs font-semibold text-muted"
                                                          >{{ earlierNote() }}</span
                                                        >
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
                                                      [class.bg-subtle]="
                                                        candidate.similarity !== null
                                                      "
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
                                  } @else {
                                    <div
                                      [id]="'details-' + row.key"
                                      class="flex flex-col gap-1.5 bg-ground px-3.5 pt-1 pb-3 text-sm"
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
                                }
                              </li>
                            }
                          </ul>
                        } @else if (isOpen(group)) {
                          <ul [id]="'group-' + group.key">
                            @for (row of group.rows; track row.key) {
                              <!-- Label over value, so the value has the column's width; how sure only where it
                               is too little, and a person's change as a tag (design 5A). A click, Enter or a
                               tap keeps its place marked; a double click, or L, goes there. -->
                              <li
                                class="flex flex-col border-t border-subtle"
                                [class.bg-attention-surface]="row.doubts.length > 0"
                              >
                                <button
                                  type="button"
                                  [id]="'value-' + row.key"
                                  class="flex w-full cursor-pointer items-start gap-3 px-3.5 py-2 text-left hover:bg-subtle"
                                  [class]="insetOutline"
                                  [class.shadow-[inset_3px_0_0_var(--color-attention-mark)]]="
                                    row.doubts.length > 0 && held() !== row.key
                                  "
                                  [class.shadow-[inset_4px_0_0_var(--color-info-mark)]]="
                                    held() === row.key
                                  "
                                  [class.bg-info-surface]="held() === row.key"
                                  [attr.aria-pressed]="held() === row.key"
                                  [attr.aria-describedby]="
                                    row.derived || row.doubts.length > 0 ? 'about-' + row.key : null
                                  "
                                  [attr.aria-keyshortcuts]="row.places.length > 0 ? 'L' : null"
                                  (mouseenter)="hot.set(row.key)"
                                  (mouseleave)="hot.set(null)"
                                  (focus)="hot.set(row.key)"
                                  (blur)="hot.set(null)"
                                  (click)="hold(row)"
                                  (keydown.l)="locate(row)"
                                  (dblclick)="locate(row)"
                                >
                                  <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                                    <span class="text-xs text-muted">{{ row.label }}</span>
                                    @if (row.value === null) {
                                      <span class="text-sm text-muted italic" i18n
                                        >— not on the document</span
                                      >
                                    } @else {
                                      <span class="text-base font-semibold wrap-anywhere">{{
                                        row.value
                                      }}</span>
                                    }
                                  </span>
                                  <span class="flex shrink-0 items-center gap-1.5 pt-4">
                                    @if (row.doubts.length > 0) {
                                      <span
                                        class="inline-flex h-6 items-center gap-1 rounded-full border border-attention-line bg-surface px-2 text-xs font-bold text-attention-ink"
                                      >
                                        <span aria-hidden="true" class="text-attention-mark"
                                          >◆</span
                                        >
                                        @if (row.confidence !== null) {
                                          <span class="tabular-nums">{{ row.confidence }} %</span>
                                          <span class="sr-only" i18n>sure, please check</span>
                                        } @else {
                                          <span class="sr-only" i18n>Please check</span>
                                        }
                                      </span>
                                    } @else if (row.changed) {
                                      <span
                                        class="inline-flex h-6 items-center rounded-full border border-info-line bg-info-surface px-2 text-xs font-bold text-info-ink"
                                        i18n
                                        >changed</span
                                      >
                                    } @else if (row.computed) {
                                      <span
                                        class="text-sm font-extrabold text-muted"
                                        aria-hidden="true"
                                        >=</span
                                      >
                                    }
                                  </span>
                                </button>
                                @if (row.derived || row.doubts.length > 0) {
                                  <div
                                    [id]="'about-' + row.key"
                                    class="flex flex-col gap-0.5 px-3.5 pb-2"
                                  >
                                    @if (row.derived) {
                                      <span class="text-xs whitespace-pre-line text-muted">{{
                                        row.derived
                                      }}</span>
                                    }
                                    @for (doubt of row.doubts; track $index) {
                                      <span class="text-xs font-semibold text-attention-ink">{{
                                        doubt
                                      }}</span>
                                    }
                                  </div>
                                }
                              </li>
                            }
                          </ul>
                        }
                      </div>
                    }
                  </div>
                }
              </div>
            </div>
            @if (editing()) {
              <!-- At the bottom of the column, as the document window's decisions; across the
                   window's bottom on a phone. -->
              <div
                role="group"
                [attr.aria-label]="editingLabel()"
                class="z-10 flex flex-wrap items-center gap-2 border-t border-subtle bg-surface px-5 py-2.5 max-md:shadow-card max-md:[@media(min-height:32rem)]:sticky max-md:[@media(min-height:32rem)]:bottom-0"
              >
                <span class="basis-full text-sm text-muted">{{ editingLabel() }}</span>
                <button
                  uiButton="secondary"
                  class="ml-auto"
                  size="small"
                  type="button"
                  (click)="cancelEdit()"
                  i18n
                >
                  Cancel
                </button>
                <!-- The form's own submit, though it stands in the bar: found with the form's fields. -->
                <button
                  uiButton="primary"
                  size="small"
                  type="submit"
                  [attr.form]="'group-' + editing()"
                  [attr.aria-disabled]="saving() || null"
                  i18n
                >
                  Save
                </button>
                <!-- There from the start of the edit, so a failure is read out, the same one again too. -->
                <p
                  aria-live="assertive"
                  class="basis-full text-sm font-semibold text-danger-ink empty:hidden"
                >
                  {{ saveFailure() }}
                </p>
              </div>
            } @else if (canEdit()) {
              <!-- The invoice's decision (#349, design canvas version 114): a checked invoice is
                   read-only, and its document stays, until the check is taken back (ADR 0046). -->
              <div
                role="group"
                aria-label="Check"
                i18n-aria-label
                class="z-10 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-subtle bg-surface px-5 py-2.5 max-md:shadow-card max-md:[@media(min-height:32rem)]:sticky max-md:[@media(min-height:32rem)]:bottom-0"
              >
                @if (!checked() && accountsBlock(); as block) {
                  <p id="check-block" class="min-w-0 flex-1 text-sm text-muted">{{ block }}</p>
                }
                <button
                  id="check"
                  uiButton="primary"
                  size="small"
                  type="button"
                  class="ml-auto"
                  [attr.aria-disabled]="checking() || (!checked() && !!accountsBlock()) || null"
                  [attr.aria-describedby]="!checked() && accountsBlock() ? 'check-block' : null"
                  (click)="toggleCheck()"
                >
                  @if (checked()) {
                    <ng-container i18n>Take back the check</ng-container>
                  } @else {
                    <ng-container i18n>Mark as checked</ng-container>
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
  protected readonly ref = inject<DialogRef<void>>(DialogRef);
  protected readonly round = ROUND_OVERLAY;
  protected readonly summary = inject<InvoiceWindowData>(DIALOG_DATA).invoice;
  private readonly api = inject(InvoicesService);
  private readonly settings = inject(SettingsService);
  private readonly charts = inject(ChartsService);
  private readonly documents = inject(DocumentsService);
  private readonly dialogs = inject(UiDialogs);
  private readonly dialog = inject(Dialog);
  private readonly organizations = inject(Organizations);
  private readonly locale = inject(LOCALE_ID);
  private readonly timezone = inject(DATE_PIPE_DEFAULT_OPTIONS, { optional: true })?.timezone;
  private readonly page = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  protected readonly regionOutline = FOCUS_OUTLINE_INSET;
  protected readonly insetOutline = FOCUS_OUTLINE_INSET;
  protected readonly buttonOutline = FOCUS_OUTLINE;
  private readonly marks = viewChild.required<TemplateRef<unknown>>('marks');
  private readonly region = viewChild<ElementRef<HTMLElement>>('region');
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
  /** The groups a person opened; only the document starts open. */
  private readonly opened = signal(new Set(['document']));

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
  protected readonly amountLabel = computed(() =>
    this.invoice()?.values.find((value) => value.field === 'amountsAre')?.value === 'GROSS'
      ? $localize`Gross`
      : $localize`Net`,
  );
  /**
   * What keeps the invoice from being checked for its accounts (#490), as the bar says it; null when
   * nothing does.
   */
  protected readonly accountsBlock = computed(() => {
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
        return $localize`The accounts are being chosen. The invoice can be checked once they are.`;
      case 'WAITING':
        return $localize`The accounts are chosen once the values to check are cleared. Then the invoice can be checked.`;
    }
    // As accountsNeedAction counts them: a missing account only once the assignment ended.
    const ended = invoice.accountAssignment === 'DONE' || invoice.accountAssignment === 'FAILED';
    const open = rows.filter(
      (row) =>
        !!accountAt(invoice, row.parts!.place)?.doubts.length || (ended && !row.account?.number),
    ).length;
    return open === 1
      ? $localize`1 position needs your check before the invoice can be checked.`
      : $localize`${open}:count: positions need your check before the invoice can be checked.`;
  });

  /** The values to check, in the order they are shown. */
  protected readonly toCheck = computed(() =>
    this.groups().flatMap((group) =>
      group.rows.filter((row) => row.doubts.length > 0).map((row) => ({ group, row })),
    ),
  );

  /** The part of the invoice the right column shows (design 4B); what to check first while anything is open. */
  private readonly chosenTab = signal<Tab | null>(null);
  protected readonly tab = computed<Tab>(
    () => this.chosenTab() ?? (this.toCheck().length > 0 || this.lowAverage() ? 'check' : 'values'),
  );
  protected readonly tabs = computed(() => {
    const positions = this.groups().find((group) => group.key === 'positions');
    return [
      {
        key: 'check' as const,
        label: $localize`:tab|The tab of what to check first:Check`,
        count: this.toCheck().length || null,
      },
      { key: 'values' as const, label: $localize`:tab:Values`, count: null },
      ...(positions
        ? [
            {
              key: 'positions' as const,
              label: $localize`:tab:Positions`,
              count: positions.rows.filter((row) => !row.computed).length,
            },
          ]
        : []),
      { key: 'history' as const, label: $localize`:tab:History`, count: null },
    ];
  });
  /** The groups the chosen tab shows: the positions on their own tab, the other values on theirs. */
  protected readonly shownGroups = computed(() =>
    this.groups().filter((group) =>
      this.tab() === 'positions' ? group.key === 'positions' : group.key !== 'positions',
    ),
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

  /** No single value stands out, and still the analysis was not sure enough of the invoice. */
  protected readonly lowAverage = computed(() => {
    const invoice = this.invoice();
    if (
      !invoice ||
      invoice.averageConfidence >= invoice.averageThreshold ||
      this.toCheck().length > 0
    ) {
      return null;
    }
    return $localize`Not sure enough on average: the analysis is at ${invoice.averageConfidence}:average: %, your organization asks for ${invoice.averageThreshold}:threshold: %. Please check the invoice as a whole.`;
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
  protected readonly reasons = REASONS;
  /** The group being edited (#352, design canvas version 114, "Rechnung"); one at a time. */
  protected readonly editing = signal<ValueGroup['key'] | null>(null);
  /** What the person typed, by field; a field not in it stands as it is. */
  protected readonly draft = signal<Record<string, string>>({});
  protected readonly reason = signal<ValueChange.ReasonEnum | ''>('');
  protected readonly reasonWords = signal('');
  protected readonly reasonError = signal<string | null>(null);
  protected readonly saving = signal(false);
  /**
   * Not while a group is edited or a change is saved: two changes at once would each come back
   * without the other, and the later answer would hide the earlier change.
   */
  protected readonly mayChangePositions = computed(
    () => !this.editing() && !this.saving() && !this.checked() && !this.checking(),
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
  /** Each field with a place gets a number, at its place on the page and at its field. */
  protected readonly badges = computed(() => {
    const badges = new Map<string, number>();
    this.fieldsInEdit()
      .filter((field) => field.places.length > 0)
      .forEach((field) => badges.set(field.field, badges.size + 1));
    return badges;
  });
  protected readonly editingLabel = computed(() => {
    const group = this.groups().find((each) => each.key === this.editing());
    return group ? $localize`${group.label}:group: is being edited` : '';
  });

  protected editLabel(group: ValueGroup): string {
    return $localize`Edit ${group.label}:group:`;
  }

  protected formLabel(group: ValueGroup): string {
    return $localize`Editing ${group.label}:group:`;
  }

  protected note(group: ValueGroup): string | null {
    const invoice = this.invoice();
    return invoice ? changeNote(group, invoice) : null;
  }

  protected readonly reasonLabel = reasonLabel;

  protected startEdit(group: ValueGroup): void {
    this.draft.set({});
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

  /** Esc leaves the edit, not the window: the window closes with a second one. */
  protected escape(event: Event): void {
    event.stopPropagation();
    this.cancelEdit();
  }

  protected type(field: string, text: string): void {
    this.draft.update((draft) => ({ ...draft, [field]: text }));
  }

  protected pickReason(reason: string): void {
    this.reason.set(reason as ValueChange.ReasonEnum | '');
    this.reasonError.set(null);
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
    const standing = new Map(this.fieldsInEdit().map((field) => [field.field, field.text]));
    const values = Object.fromEntries(
      Object.entries(this.draft()).filter(
        ([field, text]) => text.trim() !== (standing.get(field) ?? '').trim(),
      ),
    );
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
      this.focusGroup('positions');
    } else {
      this.toast().say(outcome.text);
      if (outcome.checked) {
        await this.refresh(invoice.id);
      }
      if (outcome.ends && !this.destroyRef.destroyed) {
        // The button that asked is gone with the rights or the check.
        this.focusSelector(outcome.checked ? '#check' : '#head-positions');
      }
    }
  }

  private openPosition(
    invoice: InvoiceDetail,
    index: number,
    number: number | null,
    amount: string | null,
  ): void {
    // Where focus goes once it closes: back to what opened it, unless that is gone.
    let focusAfter: string | null = null;
    const opener = this.page.activeElement as HTMLElement | null;
    const data: PositionDialogData = {
      number,
      standing:
        number === null
          ? { description: '', quantity: '', unit: '', unitPrice: '', discount: '', rate: '' }
          : positionTexts(invoice, index),
      amount,
      gross: invoice.values.find((value) => value.field === 'amountsAre')?.value === 'GROSS',
      currency: currencyOf(invoice),
      locale: this.locale,
      account: this.accountData(invoice, index),
      save: async (parts, choice) => {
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
          outcome = await this.send(this.api.changeInvoiceValues(invoice.id, { values }));
        }
        const valuesSaved = outcome === 'saved' && Object.keys(values).length > 0;
        if (outcome === 'saved' && choice && !this.destroyRef.destroyed) {
          outcome = await this.send(this.api.choosePositionAccount(invoice.id, index, choice));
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
          focusAfter = outcome.checked ? '#check' : '#head-positions';
          return true;
        }
        return outcome.text;
      },
    };
    const ref = this.dialog.open<void, PositionDialogData, PositionDialog>(PositionDialog, {
      data,
      ariaModal: true,
      ariaLabelledBy: 'position-dialog-title',
      autoFocus: '[data-initial-focus]',
      // Restored here: the button that opened it may be gone, with rights lost or the invoice checked.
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
      if (focusAfter) {
        this.focusSelector(focusAfter);
      } else if (opener?.isConnected) {
        opener.focus();
      } else {
        this.focusSelector('#head-positions');
      }
    });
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
    const block = this.accountsBlock();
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
        // focus: focus goes to the first group's heading instead of falling back to the page.
        await this.organizations.selectAny().catch(() => undefined);
        if (!this.destroyRef.destroyed) {
          this.toast().say($localize`You may no longer check invoices in this organization.`);
          this.focusSelector('[id^="head-"]');
        }
      } else if (rejected(HttpStatusCode.UnprocessableEntity)) {
        // An account changed meanwhile, as an assignment ended: shown as it now is, with what needs a look.
        this.failCheck(
          $localize`A position's account needs your check first. The invoice shows it as it is now.`,
        );
        await this.refresh(invoice.id);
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
    // Typed values are not lost to a click beside the window: the edit is left through its bar.
    effect(() => (this.ref.disableClose = this.editing() !== null));
    // The tab stays where the invoice opened, or where the person went: an invoice read again, after
    // a save or while the accounts are chosen, does not move the column under them.
    effect(() => {
      if (this.invoice() && untracked(this.chosenTab) === null) {
        this.chosenTab.set(untracked(this.tab));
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
            this.accountsBlock() ?? $localize`The accounts are chosen. The invoice can be checked.`,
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
    void this.load();
    this.destroyRef.onDestroy(() => clearTimeout(this.focusTimer));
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

  // A group being edited is open: its form shows whatever the heading said before.
  protected isOpen(group: ValueGroup): boolean {
    return this.editing() === group.key || this.opened().has(group.key);
  }

  protected toggle(group: ValueGroup): void {
    if (this.editing() === group.key) {
      return;
    }
    const opened = new Set(this.opened());
    if (!opened.delete(group.key)) {
      opened.add(group.key);
    }
    this.opened.set(opened);
  }

  protected selectTab(tab: Tab): void {
    // The form being edited is on the tab shown: another would take it away, and its Save with it.
    if (this.editing()) {
      return;
    }
    this.chosenTab.set(tab);
    // The positions are the tab's whole content: open on it.
    if (tab === 'positions') {
      this.opened.set(new Set([...this.opened(), 'positions']));
    }
  }

  /** Arrows move between the tabs, as a tab list does; Home and End to the first and the last. */
  protected tabKey(event: KeyboardEvent): void {
    if (this.editing()) {
      return;
    }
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

  /** To a value to check: its tab and group open, and focus moves to it, so it is read out. */
  protected goTo(group: ValueGroup, row: ValueRow): void {
    if (this.editing()) {
      return;
    }
    this.chosenTab.set(group.key === 'positions' ? 'positions' : 'values');
    this.opened.set(new Set([...this.opened(), group.key]));
    if (group.key === 'positions') {
      this.held.set(row.key);
    }
    afterNextRender(
      () => {
        const target = this.page.getElementById(`value-${row.key}`);
        // A position's line is its button; a value's line takes focus itself.
        (target?.querySelector<HTMLElement>(':scope > div > button') ?? target)?.focus();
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
