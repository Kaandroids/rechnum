import { Dialog } from '@angular/cdk/dialog';
import { DATE_PIPE_DEFAULT_OPTIONS, DOCUMENT, formatDate } from '@angular/common';
import { HttpEventType, HttpStatusCode } from '@angular/common/http';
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
import { RouterLink } from '@angular/router';
import { firstValueFrom, Subscription } from 'rxjs';
import { DocumentResponse, DocumentsService, DocumentSummary } from '../api';
import { apiFailure } from '../auth/api-failure';
import { Session } from '../auth/session';
import { Organizations } from '../organization/organizations';
import { UiButton, UiHeading, UiIcon, UiLink } from '../ui';
import { fileSize, inDoubt, personName } from './document-format';
import { openDocumentWindow } from './document-window';
import { UploadsUnderWay } from './uploads-under-way';

/** The largest file the backend takes (DocumentIntake.MAX_BYTES, ADR 0031). */
const MAX_BYTES = 20 * 1024 * 1024;
/** How every PDF begins, whatever its name or type says; the backend checks the same (ADR 0031). */
const PDF_HEADER = '%PDF-';

type State =
  | 'waiting'
  | 'uploading'
  | 'done'
  | 'duplicate'
  /** Out of the inbox after a decision in its window (in the trash, deleted), or unknown how it is. */
  | 'aside'
  | 'notPdf'
  | 'tooBig'
  | 'limited'
  | 'forbidden'
  | 'failed';

/** A file chosen in this visit of the page, and how far it got. */
interface FileUpload {
  key: number;
  file: File;
  state: State;
  progress: number;
  /** The document it became. */
  document: DocumentSummary | null;
  /** What a decision in the document's window made of it, said instead of what it was. */
  note: string | null;
  /** For a possible duplicate: who uploaded the same file when, as far as it could be read. */
  original: string | null;
  /** The organization it was chosen for, which it is only ever sent to. */
  organizationId: string | null;
  retryAfterMinutes: number;
}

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
  host: {
    class: 'flex flex-col gap-6',
    // A file dropped just outside the field is not opened by the browser in place of the app.
    '(window:dragover)': '$event.preventDefault()',
    '(window:drop)': '$event.preventDefault()',
    // Closing the tab or reloading drops the files under way too: the browser asks its own way.
    '(window:beforeunload)': 'warnBeforeUnload($event)',
  },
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
        (dragleave)="dragLeave($event)"
        (drop)="drop($event)"
      >
        <ui-icon name="upload" [size]="32" class="text-muted" />
        <span class="font-display text-lg font-extrabold" i18n>Drag files here</span>
        <span
          class="text-sm text-muted"
          i18n="Between 'Drag files here' and the button 'Choose files' below it"
          >or</span
        >
        <!-- Looks like a button; the label around it is what takes the click and the focus. -->
        <span
          class="inline-flex h-10 items-center gap-2 rounded-md border border-line-strong bg-surface px-3.5 text-sm font-bold text-ink"
        >
          <ui-icon name="folder" [size]="14" />
          <ng-container i18n>Choose files</ng-container>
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
      <p
        id="upload-viewer"
        tabindex="-1"
        class="max-w-2xl rounded-md bg-ground p-4 text-sm outline-none"
        i18n
      >
        Accountants, administrators and owners upload documents. You can see them in the inbox.
      </p>
    }

    <!-- What each file came to, one line each, so results that come quickly are all read out. -->
    <div role="log" class="sr-only">
      @for (line of announcements(); track $index) {
        <p>{{ line }}</p>
      }
    </div>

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
                class="flex size-10 shrink-0 items-center justify-center rounded-md bg-info-surface text-accent"
              >
                <ui-icon name="document" [size]="20" />
              </span>
              <div class="flex min-w-0 flex-[1_1_16rem] flex-col gap-1.5">
                <span class="flex flex-wrap items-baseline gap-x-2.5">
                  <span
                    [id]="'upload-name-' + upload.key"
                    tabindex="-1"
                    class="font-bold wrap-anywhere outline-none"
                    >{{ upload.file.name }}</span
                  >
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
                  (click)="open(upload, document)"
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
  private readonly session = inject(Session);
  private readonly dialog = inject(Dialog);
  private readonly locale = inject(LOCALE_ID);
  private readonly timezone = inject(DATE_PIPE_DEFAULT_OPTIONS, { optional: true })?.timezone;
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly page = inject(DOCUMENT);
  private readonly underWay = inject(UploadsUnderWay);

  protected readonly view = $localize`:open a document|Opens an uploaded document:View`;
  protected readonly check = $localize`:open a duplicate|Opens an uploaded possible duplicate:Check`;
  protected readonly canEdit = computed(() => this.organizations.can('EDIT_DOCUMENTS'));
  protected readonly uploads = signal<FileUpload[]>([]);
  protected readonly dragging = signal(false);
  protected readonly announcements = signal<string[]>([]);

  protected readonly heading = computed(() => {
    const count = this.uploads().length;
    return count === 1
      ? $localize`This visit · 1 file`
      : $localize`This visit · ${count}:count: files`;
  });

  protected readonly dropClasses = computed(
    () =>
      // The input is hidden; the label shows its keyboard focus, as every control does.
      'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ' +
      (this.dragging()
        ? 'border-accent bg-info-surface'
        : 'border-line-strong bg-ground/50 hover:bg-ground'),
  );

  private nextKey = 0;
  /** One upload at a time, in the order chosen. */
  private queue = Promise.resolve();
  /** Until when the backend refuses uploads (429): files waiting till then are not sent. */
  private limitedUntil = 0;
  private current: Subscription | null = null;

  constructor() {
    this.underWay.watch(
      computed(() =>
        this.uploads()
          .filter((upload) => upload.state === 'waiting' || upload.state === 'uploading')
          .map((upload) => ({ name: upload.file.name, detail: this.message(upload) })),
      ),
    );
    // Leaving the page stops the file being sent; the ones still waiting are not sent.
    this.destroyRef.onDestroy(() => {
      this.current?.unsubscribe();
      this.underWay.watch(null);
    });
  }

  /**
   * Whether the page may be left (its route's guard): files under way would be dropped, so the
   * member is asked. Not after the session ended, which nothing could upload in anyway.
   */
  mayLeave(): boolean | Promise<boolean> {
    return !this.session.authenticated() || this.underWay.mayLeave();
  }

  protected warnBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.underWay.files().length > 0) {
      event.preventDefault();
    }
  }

  protected dragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(true);
  }

  /**
   * Browsers also send dragleave when the pointer moves onto the field's icon or text: only leaving
   * the field itself ends the highlight, which would flicker otherwise (#329).
   */
  protected dragLeave(event: DragEvent): void {
    const field = event.currentTarget as HTMLElement;
    if (!field.contains(event.relatedTarget as Node | null)) {
      this.dragging.set(false);
    }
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
    this.update(upload.key, { state: 'waiting', progress: 0, note: null });
    this.enqueue(upload.key);
    // The button goes with the failure: focus stays in its row.
    afterNextRender(() => this.page.getElementById(`upload-name-${upload.key}`)?.focus(), {
      injector: this.injector,
    });
  }

  protected size(bytes: number): string {
    return fileSize(bytes, this.locale);
  }

  protected progressLabel(upload: FileUpload): string {
    return $localize`${upload.file.name}:fileName: is being uploaded`;
  }

  protected message(upload: FileUpload): string {
    if (upload.note) {
      return upload.note;
    }
    switch (upload.state) {
      case 'waiting':
        return $localize`Waiting…`;
      case 'uploading':
        return $localize`Uploading… ${upload.progress}:progress: %`;
      case 'done':
        return $localize`In the inbox.`;
      case 'aside':
        // Only after a decision, which brings its own note.
        return '';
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
      case 'forbidden':
        return $localize`Not uploaded: you may no longer upload documents in this organization.`;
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
      case 'aside':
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
      case 'aside':
        return 'border-line';
      default:
        return 'border-danger-line';
    }
  }

  /**
   * Opens the document it became. A decision taken there, such as putting it in the trash, is said
   * in its row instead of what it was before; the row opens the document as the decision left it,
   * to bring it back or delete it, until it is deleted for good.
   */
  protected async open(upload: FileUpload, document: DocumentSummary): Promise<void> {
    const done = await firstValueFrom(openDocumentWindow(this.dialog, document).closed);
    if (!done || this.destroyRef.destroyed) {
      return;
    }
    const now = done.document ?? null;
    this.update(upload.key, {
      note: done.notice,
      document: now,
      state: !now || now.discardedAt ? 'aside' : inDoubt(now) ? 'duplicate' : 'done',
    });
    if (!now) {
      // Its button, where focus came back from the window, is gone: focus stays in its row.
      afterNextRender(() => this.page.getElementById(`upload-name-${upload.key}`)?.focus(), {
        injector: this.injector,
      });
    }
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
      organizationId: this.session.organizationId(),
      retryAfterMinutes: 0,
      note: null,
    }));
    // Shown newest first, as the inbox lists them; sent in the order chosen.
    this.uploads.update((uploads) => [...[...added].reverse(), ...uploads]);
    added.forEach((upload) => this.enqueue(upload.key));
  }

  private enqueue(key: number): void {
    // A file that fails in an unforeseen way must not hold up the ones after it.
    this.queue = this.queue
      .then(() => this.upload(key))
      .catch(() => this.finish(key, { state: 'failed' }));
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
    if (!(await isPdf(upload.file).catch(() => false))) {
      // Unreadable, such as moved or changed since it was chosen: not sent either.
      return this.finish(key, { state: 'notPdf' });
    }
    // The world may have changed while the file was read: after leaving the page or switching to
    // another organization, nothing more is sent, least of all to an organization it was not chosen
    // for (the token is the session's, whichever organization it holds now).
    if (this.destroyRef.destroyed || this.session.organizationId() !== upload.organizationId) {
      return;
    }
    if (!this.canEdit()) {
      return this.finish(key, { state: 'forbidden' });
    }
    const wait = this.limitedUntil - Date.now();
    if (wait > 0) {
      // Refused anyway until then: not sent, so it costs neither the time nor the limit.
      return this.finish(key, { state: 'limited', retryAfterMinutes: Math.ceil(wait / 60_000) });
    }
    this.update(key, { state: 'uploading', progress: 0 });
    let document: DocumentResponse;
    try {
      document = await this.send(key, upload.file);
      // In the inbox now: leaving no longer drops it, while its details are still read.
      this.update(key, { state: 'done' });
    } catch (error) {
      if (this.destroyRef.destroyed) {
        return;
      }
      const failure = apiFailure(error);
      if (failure.kind === 'rate-limited') {
        this.limitedUntil = Date.now() + failure.retryAfterMinutes * 60_000;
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
        if (!this.canEdit() && !this.destroyRef.destroyed) {
          this.finish(key, { state: 'forbidden' });
          // The drop field goes with the right: focus moves on to what says so.
          afterNextRender(() => this.page.getElementById('upload-viewer')?.focus(), {
            injector: this.injector,
          });
          return;
        }
      }
      return this.finish(key, { state: 'failed' });
    }
    if (this.destroyRef.destroyed) {
      return;
    }
    // In the inbox now, whatever comes after: a failed read below must not offer to send it again.
    let summary: DocumentSummary | null = null;
    try {
      summary = await this.summary(document.id);
    } catch {
      // Without it the row cannot open the document; it still says where the document is.
    }
    if (!document.duplicateOf) {
      return this.finish(key, { state: 'done', document: summary });
    }
    return this.finish(key, {
      state: 'duplicate',
      document: summary,
      original: await this.uploaderOf(document.duplicateOf),
    });
  }

  /** Sends the file, showing how much of it is sent. */
  private send(key: number, file: File): Promise<DocumentResponse> {
    return new Promise((resolve, reject) => {
      let answered = false;
      this.current = this.api.uploadDocument(file, 'events', true).subscribe({
        next: (event) => {
          if (event.type === HttpEventType.UploadProgress && event.total) {
            this.update(key, { progress: Math.round((event.loaded / event.total) * 100) });
          } else if (event.type === HttpEventType.Response && event.body) {
            answered = true;
            resolve(event.body);
          }
        },
        error: reject,
        // Ended without an answer, such as cancelled: the queue goes on rather than waiting forever.
        complete: () => {
          if (!answered) {
            reject(new Error('The upload ended without an answer'));
          }
        },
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
      this.announcements.update((lines) => [
        ...lines,
        `${upload.file.name}: ${this.message(upload)}`,
      ]);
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
