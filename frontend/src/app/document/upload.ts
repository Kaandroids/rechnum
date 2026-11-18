import { Dialog } from '@angular/cdk/dialog';
import { DATE_PIPE_DEFAULT_OPTIONS, formatDate } from '@angular/common';
import { HttpEventType, HttpStatusCode } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  LOCALE_ID,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom, Subscription } from 'rxjs';
import { DocumentsService, DocumentSummary } from '../api';
import { apiFailure } from '../auth/api-failure';
import { Organizations } from '../organization/organizations';
import { UiButton, UiHeading, UiIcon, UiLink } from '../ui';
import { FOCUS_OUTLINE } from '../ui/focus';
import { fileSize, personName } from './document-format';
import { DocumentWindow, DocumentWindowData, DocumentWindowResult } from './document-window';

/** The largest file the backend takes (DocumentIntake.MAX_BYTES, ADR 0031). */
const MAX_BYTES = 20 * 1024 * 1024;
/** How every PDF begins, whatever its name or type says; the backend checks the same (ADR 0031). */
const PDF_HEADER = '%PDF-';

type State =
  'waiting' | 'uploading' | 'done' | 'duplicate' | 'notPdf' | 'tooBig' | 'limited' | 'failed';

/** A file chosen in this visit of the page, and how far it got. */
interface FileUpload {
  key: number;
  file: File;
  state: State;
  progress: number;
  /** The document it became. */
  document: DocumentSummary | null;
  /** For a possible duplicate: who uploaded the same file when, as far as it could be read. */
  original: string | null;
  retryAfterMinutes: number;
}

const UPLOAD_ICON = 'M8 11V3.5M5 6.5L8 3.5l3 3M3 12.5h10';

/**
 * Uploading documents (#268, ADR 0031; design canvas "Eingang", the upload screen). Files are
 * checked here as the backend checks them, so a file that would be refused is not sent, and are
 * then uploaded one after another, each showing how far it got. Leaving the page stops what has not
 * been sent yet.
 */
@Component({
  selector: 'app-upload',
  imports: [RouterLink, UiButton, UiHeading, UiIcon, UiLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-6' },
  template: `
    <div class="flex max-w-2xl flex-col gap-2">
      <a uiLink routerLink="/inbox" class="self-start text-sm">
        <!-- &ngsp; keeps the space Angular would drop between the two. -->
        <span aria-hidden="true">←</span>&ngsp;<ng-container i18n>Inbox</ng-container>
      </a>
      <h1 uiHeading i18n>Upload documents</h1>
      <p class="text-muted" i18n>
        PDF files up to 20 MB, several at once. Each file becomes a document in the inbox.
      </p>
    </div>

    @if (canEdit()) {
      <label
        class="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed px-6 py-12 text-center transition-colors"
        [class]="dropClasses()"
        (dragover)="dragOver($event)"
        (dragleave)="dragging.set(false)"
        (drop)="drop($event)"
      >
        <ui-icon [path]="uploadIcon" [size]="32" class="text-muted" />
        <span class="font-display text-lg font-extrabold" i18n>Drag files here</span>
        <span class="text-sm text-muted">
          <ng-container i18n
            >or
            <span class="font-bold text-accent underline"
              >choose them on your computer</span
            ></ng-container
          >
        </span>
        <!-- Visually hidden, still in the tab order: the label shows its focus. -->
        <input
          type="file"
          multiple
          accept="application/pdf,.pdf"
          class="sr-only"
          (change)="pick($event)"
        />
      </label>
    } @else {
      <p class="max-w-2xl rounded-md bg-ground p-4 text-sm" i18n>
        Accountants, administrators and owners upload documents. You can see them in the inbox.
      </p>
    }

    <!-- What each file came to, for those who cannot see the list change. -->
    <p role="status" class="sr-only">{{ announcement() }}</p>

    @if (uploads().length > 0) {
      <section aria-labelledby="uploads-heading" class="flex flex-col gap-3">
        <h2 id="uploads-heading" class="font-display text-lg font-extrabold">{{ heading() }}</h2>
        <ul class="flex flex-col gap-2">
          @for (upload of uploads(); track upload.key) {
            <li
              class="flex flex-wrap items-start gap-3.5 rounded-lg border bg-surface px-4 py-3.5"
              [class]="rowBorder(upload)"
            >
              <span
                aria-hidden="true"
                class="flex h-10 w-8 shrink-0 items-end justify-center rounded-xs border border-line bg-surface pb-1 font-mono text-xs text-muted"
                >{{ kind(upload.file) }}</span
              >
              <div class="flex min-w-0 flex-[1_1_16rem] flex-col gap-1.5">
                <span class="flex flex-wrap items-baseline gap-x-2.5">
                  <span class="font-bold wrap-anywhere">{{ upload.file.name }}</span>
                  <span class="text-sm text-muted">{{ size(upload.file.size) }}</span>
                </span>
                @if (upload.state === 'uploading') {
                  <span
                    role="progressbar"
                    [attr.aria-label]="progressLabel(upload)"
                    aria-valuemin="0"
                    aria-valuemax="100"
                    [attr.aria-valuenow]="upload.progress"
                    class="block h-1.5 overflow-hidden rounded-full bg-subtle"
                  >
                    <span
                      class="block h-full rounded-full bg-accent"
                      [style.width.%]="upload.progress"
                    ></span>
                  </span>
                }
                <span class="text-sm font-semibold" [class]="messageColor(upload)">{{
                  message(upload)
                }}</span>
              </div>
              @if (upload.document; as document) {
                <button
                  uiButton="secondary"
                  size="small"
                  type="button"
                  aria-haspopup="dialog"
                  [attr.aria-describedby]="'upload-name-' + upload.key"
                  (click)="open(document)"
                >
                  {{ upload.state === 'duplicate' ? check : view }}
                </button>
              } @else if (upload.state === 'failed' || upload.state === 'limited') {
                <button
                  uiButton="secondary"
                  size="small"
                  type="button"
                  [attr.aria-describedby]="'upload-name-' + upload.key"
                  (click)="retry(upload)"
                  i18n
                >
                  Try again
                </button>
              }
              <!-- Names the row's button, which says the same in every row. -->
              <span [id]="'upload-name-' + upload.key" class="sr-only">{{ upload.file.name }}</span>
            </li>
          }
        </ul>
      </section>
    }
  `,
})
export class Upload {
  private readonly api = inject(DocumentsService);
  private readonly organizations = inject(Organizations);
  private readonly dialog = inject(Dialog);
  private readonly locale = inject(LOCALE_ID);
  private readonly timezone = inject(DATE_PIPE_DEFAULT_OPTIONS, { optional: true })?.timezone;
  private readonly destroyRef = inject(DestroyRef);

  protected readonly uploadIcon = UPLOAD_ICON;
  protected readonly view = $localize`:open a document|Opens an uploaded document:View`;
  protected readonly check = $localize`:open a duplicate|Opens an uploaded possible duplicate:Check`;
  protected readonly canEdit = computed(() => this.organizations.can('EDIT_DOCUMENTS'));
  protected readonly uploads = signal<FileUpload[]>([]);
  protected readonly dragging = signal(false);
  protected readonly announcement = signal('');

  protected readonly heading = computed(() => {
    const count = this.uploads().length;
    return count === 1
      ? $localize`This visit · 1 file`
      : $localize`This visit · ${count}:count: files`;
  });

  protected readonly dropClasses = computed(
    () =>
      `${FOCUS_OUTLINE} focus-within:outline-2 ` +
      (this.dragging()
        ? 'border-accent bg-info-surface'
        : 'border-line-strong bg-ground hover:bg-subtle'),
  );

  private nextKey = 0;
  /** One upload at a time, in the order chosen. */
  private queue = Promise.resolve();
  private current: Subscription | null = null;

  constructor() {
    // Leaving the page stops the file being sent; the ones still waiting are not sent.
    this.destroyRef.onDestroy(() => this.current?.unsubscribe());
  }

  protected dragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(true);
  }

  protected drop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    this.add(Array.from(event.dataTransfer?.files ?? []));
  }

  protected pick(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.add(Array.from(input.files ?? []));
    // The same file can be chosen again, such as after a failure.
    input.value = '';
  }

  protected retry(upload: FileUpload): void {
    this.update(upload.key, { state: 'waiting', progress: 0 });
    this.enqueue(upload.key);
  }

  protected size(bytes: number): string {
    return fileSize(bytes, this.locale);
  }

  /** The kind of file by its name, as the drop shows it: PDF, HEIC, … */
  protected kind(file: File): string {
    const extension = /\.([a-z0-9]{1,4})$/i.exec(file.name)?.[1];
    return (extension ?? '?').toUpperCase();
  }

  protected progressLabel(upload: FileUpload): string {
    return $localize`${upload.file.name}:fileName: is being uploaded`;
  }

  protected message(upload: FileUpload): string {
    switch (upload.state) {
      case 'waiting':
        return $localize`Waiting…`;
      case 'uploading':
        return $localize`Uploading… ${upload.progress}:progress: %`;
      case 'done':
        return $localize`In the inbox.`;
      case 'duplicate':
        return upload.original
          ? $localize`In the inbox, but possibly a duplicate: ${upload.original}:original: uploaded the same file.`
          : $localize`In the inbox, but possibly a duplicate: the same file was uploaded before.`;
      case 'notPdf':
        return $localize`Not uploaded: only PDF files are taken.`;
      case 'tooBig':
        return $localize`Not uploaded: larger than 20 MB. Split the file into single documents.`;
      case 'limited':
        return upload.retryAfterMinutes === 1
          ? $localize`Not uploaded: many documents were uploaded in a short time. Please try again in a minute.`
          : $localize`Not uploaded: many documents were uploaded in a short time. Please try again in ${upload.retryAfterMinutes}:minutes: minutes.`;
      case 'failed':
        return $localize`Not uploaded: something went wrong on our side. Please try again.`;
    }
  }

  protected messageColor(upload: FileUpload): string {
    switch (upload.state) {
      case 'done':
        return 'text-success-ink';
      case 'duplicate':
        return 'text-attention-ink';
      case 'waiting':
      case 'uploading':
        return 'text-muted';
      default:
        return 'text-danger-ink';
    }
  }

  protected rowBorder(upload: FileUpload): string {
    switch (upload.state) {
      case 'done':
        return 'border-success-line';
      case 'duplicate':
        return 'border-attention-line';
      case 'waiting':
      case 'uploading':
        return 'border-line';
      default:
        return 'border-danger-line';
    }
  }

  /** Opens the document it became, as the inbox does; a decision there shows in the inbox. */
  protected open(document: DocumentSummary): void {
    this.dialog.open<DocumentWindowResult, DocumentWindowData, DocumentWindow>(DocumentWindow, {
      data: { document },
      ariaModal: true,
      ariaLabelledBy: 'document-window-title',
      autoFocus: 'first-tabbable',
      restoreFocus: true,
      backdropClass: 'bg-ink/45',
      maxWidth: 'none',
    });
  }

  private add(files: File[]): void {
    if (files.length === 0 || !this.canEdit()) {
      return;
    }
    const added = files.map((file) => ({
      key: this.nextKey++,
      file,
      state: 'waiting' as State,
      progress: 0,
      document: null,
      original: null,
      retryAfterMinutes: 0,
    }));
    // Shown newest first, as the inbox lists them; sent in the order chosen.
    this.uploads.update((uploads) => [...[...added].reverse(), ...uploads]);
    added.forEach((upload) => this.enqueue(upload.key));
  }

  private enqueue(key: number): void {
    this.queue = this.queue.then(() => this.upload(key));
  }

  private async upload(key: number): Promise<void> {
    const upload = this.uploads().find((each) => each.key === key);
    if (!upload || this.destroyRef.destroyed) {
      return;
    }
    // Checked here as the backend checks them, so a file that would be refused is not sent.
    if (upload.file.size > MAX_BYTES) {
      return this.finish(key, { state: 'tooBig' });
    }
    if (!(await isPdf(upload.file))) {
      return this.finish(key, { state: 'notPdf' });
    }
    this.update(key, { state: 'uploading', progress: 0 });
    try {
      const document = await this.send(key, upload.file);
      if (this.destroyRef.destroyed) {
        return;
      }
      const summary = await this.summary(document.id);
      if (!summary.duplicateOf) {
        return this.finish(key, { state: 'done', document: summary });
      }
      return this.finish(key, {
        state: 'duplicate',
        document: summary,
        original: await this.uploaderOf(summary.duplicateOf),
      });
    } catch (error) {
      if (this.destroyRef.destroyed) {
        return;
      }
      const failure = apiFailure(error);
      if (failure.kind === 'rate-limited') {
        return this.finish(key, { state: 'limited', retryAfterMinutes: failure.retryAfterMinutes });
      }
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.PayloadTooLarge) {
        return this.finish(key, { state: 'tooBig' });
      }
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.UnsupportedMediaType) {
        return this.finish(key, { state: 'notPdf' });
      }
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden) {
        // Rights come with the list of organizations: loaded again, the page says the member may no
        // longer upload.
        await this.organizations.selectAny().catch(() => undefined);
      }
      return this.finish(key, { state: 'failed' });
    }
  }

  /** Sends the file, showing how much of it is sent. */
  private send(key: number, file: File): Promise<{ id: string }> {
    return new Promise((resolve, reject) => {
      this.current = this.api.uploadDocument(file, 'events', true).subscribe({
        next: (event) => {
          if (event.type === HttpEventType.UploadProgress && event.total) {
            this.update(key, { progress: Math.round((event.loaded / event.total) * 100) });
          } else if (event.type === HttpEventType.Response && event.body) {
            resolve(event.body);
          }
        },
        error: reject,
      });
    });
  }

  /** The document as the inbox lists it, for its window. */
  private summary(id: string): Promise<DocumentSummary> {
    return firstValueFrom(this.api.getDocument(id));
  }

  /** Who uploaded the original when, or none if it cannot be read: the doubt is said either way. */
  private async uploaderOf(id: string): Promise<string | null> {
    try {
      const original = await firstValueFrom(this.api.getDocument(id));
      const name = personName(original.uploadedBy) ?? $localize`a former member`;
      const at = formatDate(original.uploadedAt, 'short', this.locale, this.timezone);
      return $localize`${name}:name: on ${at}:at:`;
    } catch {
      return null;
    }
  }

  private finish(key: number, change: Partial<FileUpload>): void {
    if (this.destroyRef.destroyed) {
      return;
    }
    this.update(key, change);
    const upload = this.uploads().find((each) => each.key === key);
    if (upload) {
      this.announcement.set(`${upload.file.name}: ${this.message(upload)}`);
    }
  }

  private update(key: number, change: Partial<FileUpload>): void {
    this.uploads.update((uploads) =>
      uploads.map((each) => (each.key === key ? { ...each, ...change } : each)),
    );
  }
}

async function isPdf(file: File): Promise<boolean> {
  const start = await file.slice(0, PDF_HEADER.length).text();
  return start === PDF_HEADER;
}
