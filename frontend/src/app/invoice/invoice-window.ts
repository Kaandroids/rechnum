import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { DOCUMENT } from '@angular/common';
import { HttpResponse, HttpStatusCode } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  LOCALE_ID,
  signal,
  TemplateRef,
  viewChild,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DocumentsService, InvoiceDetail, InvoicesService, InvoiceSummary } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { PageToolbar } from '../document/page-toolbar';
import { PageZoom } from '../document/page-zoom';
import { PdfPages } from '../document/pdf-pages';
import { saveDownload } from '../download';
import {
  ROUND_OVERLAY,
  ROUND_OVERLAY_PANE,
  UiAlert,
  UiButton,
  UiDialogs,
  UiIcon,
  UiStatus,
} from '../ui';
import { FOCUS_OUTLINE, FOCUS_OUTLINE_INSET } from '../ui/focus';
import { calendarDay, kindLabel } from './invoice-format';
import { ValueGroup, valueGroups } from './invoice-values';

export interface InvoiceWindowData {
  invoice: InvoiceSummary;
}

/**
 * Opens an invoice in its window, from wherever it is listed. Focus goes into the window and comes
 * back to what opened it; Esc and a click outside close it.
 */
export function openInvoiceWindow(
  dialog: Dialog,
  invoice: InvoiceSummary,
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

/**
 * An invoice in a window (#345, design canvas version 121, board "Rechnung"): its document on the
 * left, the values the analysis read on the right, each with how sure the analysis is and why it is
 * to be checked. The document and the values scroll each on their own, so neither pushes the other
 * out of view.
 */
@Component({
  selector: 'app-invoice-window',
  imports: [PageToolbar, PdfPages, UiAlert, UiButton, UiIcon, UiStatus],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // As tall as the screen allows, so the document keeps its height; on a phone one column that
  // scrolls as a whole. In full screen it fills the screen, for the pages (#306).
  host: {
    class: 'flex flex-col bg-surface max-md:overflow-y-auto',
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
          @if (summary.status === 'ACTION_NEEDED') {
            <ui-status tone="attention" i18n>Action needed</ui-status>
          } @else {
            <ui-status tone="info" i18n>Analysed</ui-status>
          }
          <span class="wrap-anywhere">{{ identity() }}</span>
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
            class="min-h-0 flex-1 overflow-auto p-5 max-md:h-[26rem] max-md:flex-none"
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
            <button uiButton="text" size="small" type="button" (click)="download()">
              <ui-icon name="download" [size]="16" />
              <ng-container i18n>Download the original</ng-container>
            </button>
          </div>
        </section>

        @if (!pages.full()) {
          <aside
            aria-label="Recognised values"
            i18n-aria-label
            class="flex min-h-0 min-w-0 flex-col border-subtle md:w-93 md:shrink-0 md:border-l"
          >
            <div class="flex min-h-0 flex-1 flex-col gap-3 p-5 md:overflow-y-auto">
              <div class="flex min-h-10 items-center justify-between gap-2">
                <h3 class="font-bold" i18n>Values</h3>
                @if (toCheck().length > 0) {
                  <button
                    type="button"
                    class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-attention-line bg-attention-surface px-3 text-sm font-bold text-attention-ink"
                    [class]="buttonOutline"
                    [attr.aria-label]="nextLabel()"
                    (click)="next()"
                  >
                    <span aria-hidden="true">◆</span>
                    <ng-container i18n>{{ toCheck().length }} to check</ng-container>
                  </button>
                }
              </div>
              @if (lowAverage()) {
                <ui-alert tone="attention">{{ lowAverage() }}</ui-alert>
              }
              <div class="overflow-hidden rounded-lg border border-subtle">
                @for (group of groups(); track group.key) {
                  <div class="border-subtle not-first:border-t">
                    <h4>
                      <button
                        type="button"
                        class="flex w-full cursor-pointer items-center gap-2 bg-ground px-3.5 py-2.5 text-left font-mono text-xs tracking-wider text-muted uppercase hover:bg-subtle hover:text-ink"
                        [class]="insetOutline"
                        [attr.aria-expanded]="isOpen(group)"
                        [attr.aria-controls]="'group-' + group.key"
                        (click)="toggle(group)"
                      >
                        <ui-icon
                          name="expand"
                          [size]="14"
                          class="shrink-0 transition-transform motion-reduce:transition-none"
                          [class.-rotate-90]="!isOpen(group)"
                        />
                        <span class="flex-1">{{ group.label }}</span>
                        @if (!isOpen(group) && group.doubts > 0) {
                          <span
                            class="font-sans text-xs font-extrabold tracking-normal text-attention-mark normal-case"
                          >
                            <span aria-hidden="true">◆ {{ group.doubts }}</span>
                            <span class="sr-only" i18n>{{ group.doubts }} to check</span>
                          </span>
                        }
                      </button>
                    </h4>
                    @if (isOpen(group)) {
                      <dl [id]="'group-' + group.key">
                        @for (row of group.rows; track row.key) {
                          <!-- One group of the list: the label, the value, how sure, and the reasons
                               under the whole row, so they read as sentences, not a narrow column. -->
                          <div
                            [id]="'value-' + row.key"
                            tabindex="-1"
                            class="grid grid-cols-[8.5rem_minmax(0,1fr)_auto] items-start gap-x-2.5 gap-y-1 border-t border-subtle px-3.5 py-2.5"
                            [class]="insetOutline"
                            [class.bg-attention-surface]="row.doubts.length > 0"
                          >
                            <dt class="pt-px text-sm text-muted">{{ row.label }}</dt>
                            <dd class="flex min-w-0 flex-col gap-0.5">
                              @if (row.value === null) {
                                <span class="text-sm text-muted italic" i18n
                                  >not on the document</span
                                >
                              } @else {
                                <span class="text-sm font-bold wrap-anywhere">{{ row.value }}</span>
                              }
                              @if (row.derived) {
                                <span class="text-xs text-muted">{{ row.derived }}</span>
                              }
                            </dd>
                            <dd class="flex items-center gap-1.5 pt-px">
                              @if (row.confidence !== null) {
                                <span class="font-mono text-xs text-muted tabular-nums"
                                  >{{ row.confidence }} %</span
                                >
                              }
                              @if (row.doubts.length > 0) {
                                <span
                                  class="text-sm font-extrabold text-attention-mark"
                                  aria-hidden="true"
                                  >◆</span
                                >
                                <span class="sr-only" i18n>Please check</span>
                              } @else if (row.found) {
                                <span
                                  class="text-sm font-extrabold text-success-mark"
                                  aria-hidden="true"
                                  >✓</span
                                >
                                <span class="sr-only" i18n>Found on the document</span>
                              }
                            </dd>
                            @if (row.doubts.length > 0) {
                              <dd
                                class="col-span-3 flex flex-col gap-0.5 text-xs font-semibold text-attention-ink"
                              >
                                @for (doubt of row.doubts; track $index) {
                                  <span>{{ doubt }}</span>
                                }
                              </dd>
                            }
                          </div>
                        }
                      </dl>
                    }
                  </div>
                }
              </div>
            </div>
          </aside>
        }
      </div>
    } @else {
      <div
        role="status"
        class="flex flex-col gap-3.5 p-5"
        aria-label="Loading the invoice"
        i18n-aria-label
      >
        <span class="h-6 w-1/2 rounded-full bg-subtle"></span>
        <span class="h-3 w-1/3 rounded-full bg-subtle"></span>
        <div class="flex flex-wrap gap-5">
          <span class="h-96 flex-[1_1_20rem] rounded-lg bg-ground"></span>
          <span class="h-96 flex-[1_1_20rem] rounded-lg bg-ground"></span>
        </div>
      </div>
    }

    <ng-template #marks>
      <dl class="grid grid-cols-[3.5rem_minmax(0,1fr)] items-start gap-x-4 gap-y-3 text-sm">
        <!-- The marks on the page itself come with #347. -->
        <dt class="text-center font-extrabold text-success-mark">
          <span aria-hidden="true">✓</span><span class="sr-only" i18n>Tick</span>
        </dt>
        <dd i18n>The value was found on the document.</dd>
        <dt class="text-center font-extrabold text-attention-mark">
          <span aria-hidden="true">◆</span><span class="sr-only" i18n>Diamond</span>
        </dt>
        <dd i18n>Please check: the reason is under the value.</dd>
        <dt class="text-center font-mono text-xs text-muted">98 %</dt>
        <dd i18n>How sure the analysis is of this value.</dd>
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
  private readonly documents = inject(DocumentsService);
  private readonly dialogs = inject(UiDialogs);
  private readonly locale = inject(LOCALE_ID);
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
  /** The groups a person opened; only the document starts open. */
  private readonly opened = signal(new Set(['document']));

  protected readonly title = computed(() => this.summary.sender ?? $localize`Sender not found`);

  /** "Invoice RE-2026-11-4711 of 16 Nov 2026", as far as the document says it. */
  protected readonly identity = computed(() => {
    const kind = kindLabel(this.summary.kind) ?? $localize`:kind of document:Invoice`;
    const number = this.summary.number;
    const date = this.summary.invoiceDate
      ? calendarDay(this.summary.invoiceDate, this.locale)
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
    return invoice ? valueGroups(invoice, this.locale) : [];
  });

  /** The values to check, in the order they are shown. */
  protected readonly toCheck = computed(() =>
    this.groups().flatMap((group) =>
      group.rows.filter((row) => row.doubts.length > 0).map((row) => ({ group, row })),
    ),
  );
  private checked = -1;

  protected readonly nextLabel = computed(() => {
    const count = this.toCheck().length;
    return count === 1
      ? $localize`1 value to check: go to it`
      : $localize`${count}:count: values to check: go to the next`;
  });

  /** No single value stands out, and still the analysis was not sure enough of the invoice. */
  protected readonly lowAverage = computed(() => {
    const invoice = this.invoice();
    if (!invoice || invoice.averageConfidence >= invoice.averageThreshold) {
      return null;
    }
    return $localize`Not sure enough on average: the analysis is at ${invoice.averageConfidence}:average: %, your organization asks for ${invoice.averageThreshold}:threshold: %. Please check the invoice as a whole.`;
  });

  constructor() {
    void this.load();
  }

  protected isOpen(group: ValueGroup): boolean {
    return this.opened().has(group.key);
  }

  protected toggle(group: ValueGroup): void {
    const opened = new Set(this.opened());
    if (!opened.delete(group.key)) {
      opened.add(group.key);
    }
    this.opened.set(opened);
  }

  /** To the next value to check: its group opens, and focus moves to it, so it is read out. */
  protected next(): void {
    const all = this.toCheck();
    this.checked = (this.checked + 1) % all.length;
    const { group, row } = all[this.checked];
    this.opened.set(new Set([...this.opened(), group.key]));
    afterNextRender(
      () => {
        const target = this.page.getElementById(`value-${row.key}`);
        target?.focus();
        target?.scrollIntoView?.({ block: 'nearest' });
      },
      { injector: this.injector },
    );
  }

  protected explain(): Promise<void> {
    return this.dialogs.inform($localize`What the marks mean`, this.marks());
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
    const shown = this.response();
    if (!invoice) {
      return;
    }
    if (shown) {
      saveDownload(this.page, shown, invoice.fileName);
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
        this.fileFailure.set(apiFailureMessage(apiFailure(error)));
      }
    }
  }

  private async load(): Promise<void> {
    try {
      const invoice = await firstValueFrom(this.api.getInvoice(this.summary.id));
      if (this.destroyRef.destroyed) {
        return;
      }
      this.invoice.set(invoice);
      void this.loadFile(invoice.documentId);
    } catch (error) {
      if (this.destroyRef.destroyed) {
        return;
      }
      const failure = apiFailure(error);
      const gone = failure.kind === 'rejected' && failure.status === HttpStatusCode.NotFound;
      this.gone.set(gone);
      this.failure.set(
        gone
          ? $localize`This invoice no longer exists, or its document is in the trash.`
          : failure.kind === 'rate-limited'
            ? apiFailureMessage(failure)
            : $localize`The invoice could not be loaded. Please try again in a few minutes.`,
      );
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
