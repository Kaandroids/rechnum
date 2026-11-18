import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { DATE_PIPE_DEFAULT_OPTIONS, DatePipe, DOCUMENT, formatDate } from '@angular/common';
import { HttpResponse, HttpStatusCode } from '@angular/common/http';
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
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DocumentsService, DocumentSummary } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { saveDownload } from '../download';
import { Organizations } from '../organization/organizations';
import { UiAlert, UiButton, UiDialogs, UiIcon } from '../ui';
import { confirmDeletion, fileSize, lastDayKept, personName } from './document-format';
import { PdfPages } from './pdf-pages';

export interface DocumentWindowData {
  document: DocumentSummary;
}

/** What the window did, for the list to say and show; none when it changed nothing. */
export type DocumentWindowResult = string | null;

/**
 * A document of the inbox in a window (#267, ADR 0031): its pages, what is known about it, and what
 * a member may decide about it. A decision closes the window and the list says what happened.
 */
@Component({
  selector: 'app-document-window',
  imports: [DatePipe, PdfPages, UiAlert, UiButton, UiIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // 1040px wide as designed; on small or zoomed screens it keeps a gutter and scrolls inside.
  host: {
    class:
      'flex w-260 max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-1.5rem)] flex-col overflow-y-auto ' +
      'rounded-lg bg-surface shadow-card',
  },
  template: `
    <!-- Stays in view while the pages scroll, unless the screen is so short (zoomed) that it would
         take the whole window: then it scrolls away with them. -->
    <div
      class="z-10 flex items-start gap-3 border-b border-subtle bg-surface py-3 pr-3 pl-5 [@media(min-height:32rem)]:sticky [@media(min-height:32rem)]:top-0"
    >
      <h2
        id="document-window-title"
        class="flex-1 py-2 font-display text-xl font-extrabold wrap-anywhere"
      >
        {{ document.fileName }}
      </h2>
      <button
        uiButton="icon"
        type="button"
        aria-label="Close"
        i18n-aria-label
        (click)="ref.close(null)"
      >
        <ui-icon path="M4 4l8 8M12 4l-8 8" />
      </button>
    </div>
    <div class="flex flex-wrap">
      @if (comparing()) {
        <section
          id="comparison"
          tabindex="-1"
          aria-label="Comparison"
          i18n-aria-label
          class="flex basis-full scroll-mt-20 flex-col gap-3.5 bg-ground p-5 outline-none"
        >
          <div class="flex flex-wrap items-center justify-between gap-3">
            <span class="text-sm font-bold" i18n>Same checksum: the same file</span>
            <button uiButton="secondary" size="small" type="button" (click)="endComparison()" i18n>
              Close comparison
            </button>
          </div>
          <div class="grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-5">
            <div class="flex min-w-0 flex-col gap-2">
              <span class="text-sm" i18n
                ><strong>This document</strong> · {{ uploader(document) }},
                {{ document.uploadedAt | date: 'short' }}</span
              >
              @if (file(); as file) {
                <app-pdf-pages [file]="file" name="This document" i18n-name />
              }
            </div>
            <div class="flex min-w-0 flex-col gap-2">
              @if (original(); as original) {
                <span class="text-sm" i18n
                  ><strong>Already there</strong> · {{ uploader(original) }},
                  {{ original.uploadedAt | date: 'short' }}</span
                >
              }
              @if (originalFile(); as originalFile) {
                <app-pdf-pages [file]="originalFile" name="Already there" i18n-name />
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
            } @else if (fileFailure(); as message) {
              <p
                role="alert"
                class="rounded-md border border-line bg-surface p-4 text-sm text-muted"
              >
                {{ message }}
              </p>
            } @else {
              <p role="status" class="text-sm text-muted" i18n>Loading the document…</p>
            }
          </div>
        </div>
      }
      <aside
        aria-label="About the document"
        i18n-aria-label
        class="flex max-w-90 min-w-0 flex-[1_1_17.5rem] flex-col gap-4 self-start p-5 md:sticky md:top-16"
      >
        @if (inDoubt()) {
          <ui-alert tone="attention">
            <div class="flex flex-col gap-3">
              <span>
                <strong i18n>Possibly a duplicate.</strong>
                {{ doubt() }}
              </span>
              @if (canEdit()) {
                <div class="flex flex-wrap gap-2">
                  @if (document.duplicateOf) {
                    <button
                      id="compare"
                      uiButton="secondary"
                      size="small"
                      type="button"
                      [attr.aria-expanded]="comparing()"
                      [attr.aria-controls]="comparing() ? 'comparison' : null"
                      (click)="compare()"
                      i18n
                    >
                      Compare
                    </button>
                  }
                  <button
                    uiButton="danger"
                    size="small"
                    type="button"
                    id="discard"
                    [attr.aria-disabled]="busy() || null"
                    [attr.aria-expanded]="confirming()"
                    [attr.aria-controls]="confirming() ? 'discard-confirmation' : null"
                    (click)="askDiscard()"
                    i18n
                  >
                    Discard
                  </button>
                  <button
                    uiButton
                    size="small"
                    type="button"
                    [attr.aria-disabled]="busy() || null"
                    (click)="keep()"
                    i18n
                  >
                    Keep: a document of its own
                  </button>
                </div>
              } @else {
                <span class="font-normal" i18n
                  >Accountants, administrators and owners decide whether it stays.</span
                >
              }
            </div>
          </ui-alert>
        }
        <dl class="flex flex-col gap-3 text-sm">
          <div class="flex flex-col gap-0.5">
            <dt class="text-muted" i18n>Uploaded</dt>
            <dd class="wrap-anywhere">
              {{ uploader(document) }}, {{ document.uploadedAt | date: 'short' }}
            </dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-muted" i18n>File</dt>
            <dd>{{ fileFacts() }}</dd>
          </div>
          <div class="flex flex-col gap-0.5">
            <dt class="text-muted" i18n>Checksum (SHA-256)</dt>
            <!-- Its ends tell files apart at a glance; the whole is in the audit log. -->
            <dd class="font-mono text-xs">{{ shortChecksum }}</dd>
          </div>
        </dl>
        @if (document.discardedAt; as discardedAt) {
          <p class="rounded-md bg-ground p-3 text-sm" i18n>
            In the trash since {{ discardedAt | date: 'mediumDate' }}. Deleted for good after
            {{ lastDay(discardedAt) }}.
          </p>
        }
        @if (confirming()) {
          <div
            id="discard-confirmation"
            role="group"
            aria-label="Confirm discarding"
            i18n-aria-label
            class="flex flex-col gap-3 rounded-md border border-danger-line bg-danger-surface p-3.5 text-sm text-danger-ink"
          >
            <span id="discard-question" tabindex="-1" class="scroll-mt-20 outline-none" i18n
              ><strong>Put it in the trash?</strong> The document leaves the inbox. You can restore
              it from the trash; after the end of the following year it is deleted.</span
            >
            <div class="flex flex-wrap gap-2">
              <button
                uiButton="danger"
                size="small"
                type="button"
                [attr.aria-disabled]="busy() || null"
                (click)="discard()"
                i18n
              >
                Put in the trash
              </button>
              <button
                uiButton="secondary"
                size="small"
                type="button"
                (click)="cancelDiscard()"
                i18n
              >
                Cancel
              </button>
            </div>
          </div>
        }
        <div id="action-failure" tabindex="-1" aria-live="polite" class="outline-none empty:hidden">
          @if (actionFailure(); as message) {
            <ui-alert>{{ message }}</ui-alert>
          }
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            uiButton="secondary"
            size="small"
            type="button"
            [attr.aria-disabled]="downloading() || null"
            (click)="download()"
            i18n
          >
            Download the original
          </button>
          @if (canEdit() && !document.discardedAt && !inDoubt()) {
            <button
              uiButton="danger-text"
              size="small"
              type="button"
              id="discard"
              [attr.aria-disabled]="busy() || null"
              [attr.aria-expanded]="confirming()"
              [attr.aria-controls]="confirming() ? 'discard-confirmation' : null"
              (click)="askDiscard()"
              i18n
            >
              Discard
            </button>
          }
          @if (canEdit() && document.discardedAt) {
            <button
              uiButton="secondary"
              size="small"
              type="button"
              [attr.aria-disabled]="busy() || null"
              (click)="restore()"
              i18n
            >
              Restore from the trash
            </button>
          }
          @if (canDelete() && document.discardedAt) {
            <button
              uiButton="danger-text"
              size="small"
              type="button"
              aria-haspopup="dialog"
              [attr.aria-disabled]="busy() || null"
              (click)="deleteForGood()"
              i18n
            >
              Delete for good
            </button>
          }
        </div>
      </aside>
    </div>
  `,
})
export class DocumentWindow {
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

  protected readonly shortChecksum = `${this.document.sha256.slice(0, 8)}…${this.document.sha256.slice(-8)}`;
  protected readonly canEdit = computed(() => this.organizations.can('EDIT_DOCUMENTS'));
  protected readonly canDelete = computed(() => this.organizations.can('DELETE_DOCUMENTS'));
  /** Only while it is not in the trash: a discarded copy is out of the work, whatever it is. */
  protected readonly inDoubt = () =>
    this.document.state === 'NEEDS_ATTENTION' && !this.document.discardedAt;

  private readonly response = signal<HttpResponse<Blob> | null>(null);
  protected readonly file = computed(() => this.response()?.body ?? null);
  protected readonly fileFailure = signal<string | null>(null);
  protected readonly pageCount = signal<number | null>(null);
  /** The document this one was found to be a copy of, wherever it is now. */
  protected readonly original = signal<DocumentSummary | null>(null);
  protected readonly originalFile = signal<Blob | null>(null);
  protected readonly originalFileFailed = signal(false);
  protected readonly comparing = signal(false);
  protected readonly confirming = signal(false);
  protected readonly busy = signal(false);
  protected readonly downloading = signal(false);
  protected readonly actionFailure = signal<string | null>(null);

  protected readonly doubt = computed(() => {
    const original = this.original();
    if (!original) {
      return $localize`Exactly this file was uploaded before.`;
    }
    // Not discarded believing the original is still in the inbox (review of #292).
    if (original.discardedAt) {
      return $localize`The original is in the trash.`;
    }
    const name = this.uploader(original);
    // As the date pipe shows the other dates of the window.
    const at = formatDate(original.uploadedAt, 'short', this.locale, this.timezone);
    return $localize`${name}:name: uploaded exactly this file on ${at}:at:.`;
  });

  protected readonly fileFacts = computed(() => {
    const size = fileSize(this.document.size, this.locale);
    const pages = this.pageCount();
    if (pages === null) {
      return $localize`PDF, ${size}:size:`;
    }
    return pages === 1
      ? $localize`PDF, ${size}:size:, 1 page`
      : $localize`PDF, ${size}:size:, ${pages}:pages: pages`;
  });

  // Settles once the file shown has loaded or failed to; a download waits for it.
  private readonly fileLoaded: Promise<void>;
  private loadingOriginalFile = false;

  constructor() {
    this.fileLoaded = this.loadFile();
    if (this.document.duplicateOf && this.inDoubt()) {
      void this.loadOriginal(this.document.duplicateOf);
    }
  }

  protected uploader(document: DocumentSummary): string {
    return personName(document.uploadedBy) ?? $localize`Former member`;
  }

  protected lastDay(discardedAt: string): string {
    return lastDayKept(discardedAt, this.locale);
  }

  protected askDiscard(): void {
    this.confirming.set(true);
    // To the question, not straight to the button that discards.
    this.focus('discard-question');
  }

  protected cancelDiscard(): void {
    this.confirming.set(false);
    this.focus('discard');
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
    this.actionFailure.set(null);
    try {
      const response = await firstValueFrom(
        this.api.downloadDocument(this.document.id, 'response'),
      );
      if (!this.destroyRef.destroyed) {
        saveDownload(this.page, response, this.document.fileName);
      }
    } catch (error) {
      if (!this.destroyRef.destroyed) {
        this.actionFailure.set(apiFailureMessage(apiFailure(error)));
      }
    } finally {
      if (!this.destroyRef.destroyed) {
        this.downloading.set(false);
      }
    }
  }

  protected discard(): Promise<void> {
    return this.act(
      () => firstValueFrom(this.api.discardDocument(this.document.id)),
      $localize`“${this.document.fileName}:fileName:” is in the trash.`,
    );
  }

  protected keep(): Promise<void> {
    return this.act(
      () => firstValueFrom(this.api.keepDocument(this.document.id)),
      $localize`“${this.document.fileName}:fileName:” is now a document of its own.`,
    );
  }

  protected restore(): Promise<void> {
    return this.act(
      () => firstValueFrom(this.api.restoreDocument(this.document.id)),
      $localize`“${this.document.fileName}:fileName:” is back in the inbox.`,
    );
  }

  protected async deleteForGood(): Promise<void> {
    if (this.busy()) {
      return;
    }
    const confirmed = await confirmDeletion(this.dialogs, this.document, this.locale);
    if (!confirmed || this.destroyRef.destroyed) {
      return;
    }
    await this.act(
      () => firstValueFrom(this.api.deleteDocument(this.document.id)),
      $localize`“${this.document.fileName}:fileName:” was deleted for good. The audit log notes that the file existed.`,
    );
  }

  /** Takes a decision; done, the window closes and the list says so and shows the change. */
  private async act(call: () => Promise<unknown>, done: string): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    // Not closed by Esc or a click outside meanwhile: the list would miss the change.
    this.ref.disableClose = true;
    this.actionFailure.set(null);
    try {
      await call();
      if (!this.destroyRef.destroyed) {
        this.ref.close(done);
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
        this.ref.close(
          $localize`“${this.document.fileName}:fileName:” was changed by someone else meanwhile. The list shows it as it is now.`,
        );
        return;
      }
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden) {
        // Rights come with the list of organizations: loaded again, the window hides what the
        // member may no longer do.
        await this.organizations.selectAny().catch(() => undefined);
        if (!this.destroyRef.destroyed) {
          this.confirming.set(false);
          this.actionFailure.set($localize`You may no longer do this in this organization.`);
          // The button pressed may be gone with the permission.
          this.focus('action-failure');
        }
        return;
      }
      this.actionFailure.set(apiFailureMessage(failure));
    } finally {
      this.ref.disableClose = false;
      if (!this.destroyRef.destroyed) {
        this.busy.set(false);
      }
    }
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
