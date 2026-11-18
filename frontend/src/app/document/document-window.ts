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
  ElementRef,
  inject,
  Injector,
  LOCALE_ID,
  signal,
  viewChild,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DocumentResponse, DocumentsService, DocumentSummary } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { saveDownload } from '../download';
import { Organizations } from '../organization/organizations';
import { CLOSE_ICON, StatusTone, UiAlert, UiButton, UiDialogs, UiIcon, UiStatus } from '../ui';
import { confirmDeletion, fileSize, inDoubt, lastDayKept, personName } from './document-format';
import { PdfPages } from './pdf-pages';

export interface DocumentWindowData {
  document: DocumentSummary;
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
): DialogRef<DocumentWindowResult, DocumentWindow> {
  return dialog.open<DocumentWindowResult, DocumentWindowData, DocumentWindow>(DocumentWindow, {
    data: { document },
    ariaModal: true,
    ariaLabelledBy: 'document-window-title',
    autoFocus: 'first-tabbable',
    restoreFocus: true,
    backdropClass: 'bg-ink/45',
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

const DOWNLOAD_ICON = 'M8 2.5v8M4.5 7L8 10.5 11.5 7M3 13.5h10';

/**
 * A document of the inbox in a window (#267, ADR 0031; design canvas "Belegfenster A"): its pages,
 * what is known about it and what a member may decide about it. A possible duplicate is compared
 * with its original side by side, each with its own state and decisions. A decision on the
 * document itself closes the window and the list says what happened.
 */
@Component({
  selector: 'app-document-window',
  imports: [DatePipe, NgTemplateOutlet, PdfPages, UiAlert, UiButton, UiIcon, UiStatus],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // 1040px wide as designed; on small or zoomed screens it keeps a gutter and scrolls inside.
  host: {
    class:
      'flex w-260 max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-1.5rem)] flex-col overflow-y-auto ' +
      'rounded-lg bg-surface shadow-card',
    '[style.scroll-padding-top.px]': 'headerHeight()',
  },
  template: `
    <!-- Stays in view while the pages scroll, unless the screen is so short (zoomed) that it would
         take the whole window: then it scrolls away with them. -->
    <div
      #header
      class="z-10 flex items-start gap-3 border-b border-subtle bg-surface py-3.5 pr-3 pl-5 [@media(min-height:32rem)]:sticky [@media(min-height:32rem)]:top-0"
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
      <button
        uiButton="icon"
        type="button"
        aria-label="Close"
        i18n-aria-label
        (click)="ref.close()"
      >
        <ui-icon [path]="closeIcon" />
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

    <div class="flex flex-wrap">
      @if (comparing()) {
        <section
          id="comparison"
          tabindex="-1"
          aria-label="Comparison"
          i18n-aria-label
          class="flex basis-full flex-col gap-3.5 bg-ground p-5 outline-none"
        >
          <div class="flex flex-wrap items-center justify-between gap-3">
            <span class="flex items-center gap-2 text-sm font-bold">
              <ui-icon
                path="M8 1.5a6.5 6.5 0 110 13 6.5 6.5 0 010-13zM5 8.3l2 2 4-4.3"
                [size]="16"
                class="text-success-mark"
              />
              <ng-container i18n>Same checksum: the same file</ng-container>
            </span>
            <button uiButton="secondary" size="small" type="button" (click)="endComparison()" i18n>
              Close comparison
            </button>
          </div>
          <div class="grid grid-cols-[repeat(auto-fit,minmax(15rem,1fr))] gap-5">
            <div class="flex min-w-0 flex-col gap-3">
              <ng-container
                *ngTemplateOutlet="
                  card;
                  context: {
                    $implicit: document,
                    title: thisTitle,
                    actions: ownActions(),
                    id: 'card-this',
                  }
                "
              />
              @if (file(); as file) {
                <app-pdf-pages
                  [file]="file"
                  [name]="thisTitle"
                  (pageCount)="pageCount.set($event)"
                />
              } @else if (fileFailure(); as text) {
                <p role="alert" class="text-sm text-muted">{{ text }}</p>
              } @else {
                <p role="status" class="text-sm text-muted" i18n>Loading the document…</p>
              }
            </div>
            <div class="flex min-w-0 flex-col gap-3">
              @if (original(); as original) {
                <ng-container
                  *ngTemplateOutlet="
                    card;
                    context: {
                      $implicit: original,
                      title: originalTitle,
                      actions: originalActions(),
                      id: 'card-original',
                    }
                  "
                />
              }
              @if (originalFile(); as originalFile) {
                <app-pdf-pages [file]="originalFile" [name]="originalTitle" />
              } @else if (originalFileFailed()) {
                <p role="alert" class="text-sm text-muted" i18n>
                  The other document could not be loaded.
                </p>
              } @else {
                <p role="status" class="text-sm text-muted" i18n>Loading the document…</p>
              }
            </div>
          </div>
        </section>
      } @else {
        <div class="flex min-w-0 flex-[999_1_18rem] justify-center bg-ground p-5">
          <div class="w-full max-w-130">
            @if (file(); as file) {
              <app-pdf-pages [file]="file" (pageCount)="pageCount.set($event)" />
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
        <aside
          aria-label="About the document"
          i18n-aria-label
          class="flex min-w-0 flex-[1_1_22.5rem] flex-col self-start border-subtle md:sticky md:max-w-90 md:border-l"
          [style.top.px]="headerHeight()"
        >
          <div class="flex flex-col gap-4.5 p-5">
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
            <dl class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-sm">
              <dt class="text-xs text-muted" i18n>Uploaded by</dt>
              <dd class="wrap-anywhere">{{ uploader(document) }}</dd>
              <dt class="text-xs text-muted" i18n>On</dt>
              <dd>{{ document.uploadedAt | date: 'short' }}</dd>
              <dt class="text-xs text-muted" i18n>Checksum</dt>
              <!-- Its ends tell files apart at a glance; the whole is in the audit log. -->
              <dd class="font-mono text-xs">{{ shortChecksum }}</dd>
              @if (document.discardedAt; as discardedAt) {
                <dt class="text-xs text-muted" i18n>In the trash</dt>
                <dd i18n>
                  since {{ discardedAt | date: 'mediumDate' }}, deleted after
                  {{ lastDay(discardedAt) }}
                </dd>
              }
            </dl>
          </div>
          <div class="flex flex-col gap-2 border-t border-subtle p-5 pt-4">
            @for (action of ownActions(); track action.id) {
              <button
                [id]="action.id"
                [uiButton]="action.variant"
                type="button"
                class="w-full"
                [attr.aria-haspopup]="action.dialog ? 'dialog' : null"
                [attr.aria-disabled]="busy() || null"
                (click)="action.run()"
              >
                {{ action.label }}
              </button>
            }
            <button
              uiButton="text"
              type="button"
              class="w-full"
              [attr.aria-disabled]="downloading() || null"
              (click)="download()"
            >
              <ui-icon [path]="downloadIcon" [size]="16" />
              <ng-container i18n>Download the original</ng-container>
            </button>
          </div>
        </aside>
      }
    </div>

    <!-- A document of the comparison: its state, who uploaded it when, and its own decisions. -->
    <!-- A named group, so its buttons, called alike on both cards, say whose they are. -->
    <ng-template #card let-document let-title="title" let-actions="actions" let-id="id">
      <div
        role="group"
        [attr.aria-labelledby]="id + '-title'"
        class="flex flex-col gap-2.5 rounded-lg border border-line bg-surface p-3.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 [id]="id + '-title'" class="font-bold">{{ title }}</h3>
          <ui-status [tone]="tone(document)">{{ stateLabel(document) }}</ui-status>
        </div>
        <span class="text-sm text-muted" i18n
          >Uploaded by {{ uploader(document) }} on {{ document.uploadedAt | date: 'short' }}</span
        >
        @if (actions.length > 0) {
          <div class="flex flex-wrap gap-2">
            @for (action of actions; track action.id) {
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
          </div>
        }
      </div>
    </ng-template>
  `,
})
export class DocumentWindow {
  protected readonly closeIcon = CLOSE_ICON;
  protected readonly ref = inject<DialogRef<DocumentWindowResult>>(DialogRef);
  protected readonly document = inject<DocumentWindowData>(DIALOG_DATA).document;
  private readonly api = inject(DocumentsService);
  private readonly organizations = inject(Organizations);
  private readonly dialogs = inject(UiDialogs);
  private readonly locale = inject(LOCALE_ID);
  private readonly timezone = inject(DATE_PIPE_DEFAULT_OPTIONS, { optional: true })?.timezone;
  private readonly page = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  protected readonly downloadIcon = DOWNLOAD_ICON;
  private readonly header = viewChild.required<ElementRef<HTMLElement>>('header');
  /** The header's height: the column sticks below it, and what is focused scrolls clear of it. */
  protected readonly headerHeight = signal(0);
  protected readonly thisTitle = $localize`This document`;
  protected readonly originalTitle = $localize`Already there`;
  protected readonly shortChecksum = `${this.document.sha256.slice(0, 8)}…${this.document.sha256.slice(-8)}`;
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

  protected readonly fileFacts = computed(() => {
    const size = fileSize(this.document.size, this.locale);
    const pages = this.pageCount();
    if (pages === null) {
      return $localize`PDF · ${size}:size:`;
    }
    return pages === 1
      ? $localize`PDF · ${size}:size: · 1 page`
      : $localize`PDF · ${size}:size: · ${pages}:pages: pages`;
  });

  /** The decisions on this document, by its state and what the member may do. */
  protected readonly ownActions = computed<Action[]>(() => {
    if (!this.canEdit()) {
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
    const discard: Action = {
      id: 'discard',
      label: $localize`Put in the trash`,
      variant: 'danger-secondary',
      run: () => void this.discard(),
    };
    return this.inDoubt()
      ? [
          {
            id: 'keep',
            label: $localize`Keep: a document of its own`,
            variant: 'primary',
            run: () => void this.keep(),
          },
          discard,
        ]
      : [discard];
  });

  /** The decisions on the original, which stays in the window: the copy is still to be decided. */
  protected readonly originalActions = computed<Action[]>(() => {
    const original = this.original();
    if (!original || !this.canEdit()) {
      return [];
    }
    if (!original.discardedAt) {
      return [
        {
          id: 'discard-original',
          label: $localize`Put in the trash`,
          variant: 'danger-secondary',
          run: () => void this.discardOriginal(original),
        },
      ];
    }
    const restore: Action = {
      id: 'restore-original',
      label: $localize`Restore`,
      variant: 'secondary',
      run: () => void this.restoreOriginal(original),
    };
    return this.canDelete()
      ? [
          restore,
          {
            id: 'delete-original',
            label: $localize`Delete for good…`,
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
    if (this.document.duplicateOf && this.inDoubt()) {
      void this.loadOriginal(this.document.duplicateOf);
    }
  }

  protected tone(document: DocumentSummary): StatusTone {
    if (document.discardedAt) {
      return 'quiet';
    }
    return document.state === 'NEEDS_ATTENTION' ? 'attention' : 'info';
  }

  protected stateLabel(document: DocumentSummary): string {
    if (document.discardedAt) {
      return $localize`In the trash`;
    }
    return document.state === 'NEEDS_ATTENTION' ? $localize`Duplicate` : $localize`Received`;
  }

  protected uploader(document: DocumentSummary): string {
    return personName(document.uploadedBy) ?? $localize`Former member`;
  }

  protected lastDay(discardedAt: string): string {
    return lastDayKept(discardedAt, this.locale);
  }

  protected endComparison(): void {
    this.comparing.set(false);
    this.focus('compare');
  }

  protected compare(): void {
    this.comparing.set(true);
    this.focus('comparison');
    const original = this.document.duplicateOf;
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
      'restore-original',
      true,
    );
  }

  protected restoreOriginal(original: DocumentSummary): Promise<void> {
    return this.actOnOriginal(
      original,
      () => firstValueFrom(this.api.restoreDocument(original.id)),
      $localize`“${original.fileName}:fileName:” is back in the inbox.`,
      'discard-original',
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
    next: string,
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
        // The button pressed gives way to its opposite.
        this.focus(next);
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
    this.ref.disableClose = true;
    this.message.set(null);
    try {
      const answer = await call();
      if (!this.destroyRef.destroyed) {
        this.ref.disableClose = false;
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
        this.ref.disableClose = false;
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
      this.ref.disableClose = false;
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

  private async loadOriginal(id: string): Promise<void> {
    try {
      const original = await firstValueFrom(this.api.getDocument(id));
      if (!this.destroyRef.destroyed) {
        this.original.set(original);
      }
    } catch {
      // The doubt is then told without naming who uploaded the original; nothing else depends on it.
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
