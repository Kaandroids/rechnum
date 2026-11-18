import {
  DATE_PIPE_DEFAULT_OPTIONS,
  DatePipe,
  DOCUMENT,
  formatDate,
  formatNumber,
} from '@angular/common';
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
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DocumentCounts, DocumentPerson, DocumentsService, DocumentSummary } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { displayName } from '../auth/person';
import { UiAlert, UiButton, UiDialogs, UiHeading, UiSegment, UiSegmented, UiStatus } from '../ui';
import { FOCUS_OUTLINE_INSET } from '../ui/focus';
import { Organizations } from '../organization/organizations';

type View = 'INBOX' | 'ATTENTION' | 'TRASH';

const VIEWS: readonly View[] = ['INBOX', 'ATTENTION', 'TRASH'];
const PAGE_SIZE = 50;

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
  imports: [DatePipe, UiAlert, UiButton, UiHeading, UiSegment, UiSegmented, UiStatus],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5' },
  template: `
    <div class="flex max-w-2xl flex-col gap-2">
      <h1 uiHeading i18n>Inbox</h1>
      <p class="text-muted" i18n>
        All documents uploaded for {{ organizations.current()?.name }}. The original is archived as
        it was uploaded.
      </p>
      <!-- There from the start, so what appears in it is read out. -->
      <div aria-live="polite" class="mt-2">
        @if (notice(); as message) {
          <ui-alert tone="success">
            <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span class="wrap-anywhere">{{ message }}</span>
              <button uiButton="text" size="small" type="button" (click)="closeNotice()" i18n>
                Close
              </button>
            </div>
          </ui-alert>
        } @else if (actionFailure(); as message) {
          <ui-alert>{{ message }}</ui-alert>
        }
      </div>
    </div>

    <ui-segmented label="View" i18n-label [hideLabel]="true" class="self-start">
      @for (each of views; track each) {
        <button [uiSegment]="view() === each" (click)="pick(each)">
          {{ viewLabel(each) }}
          @if (counts(); as counts) {
            <span class="font-mono text-xs" [class.text-muted]="view() === each">{{
              countOf(counts, each)
            }}</span>
          }
        </button>
      }
    </ui-segmented>

    <section
      id="documents"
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
            <p class="max-w-xl text-sm text-muted">{{ emptyText() }}</p>
          </div>
        } @else {
          <ul>
            @for (document of documents; track document.id) {
              <li
                [id]="'document-' + document.id"
                tabindex="-1"
                class="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-subtle px-4 py-3.5 first:border-t-0 even:bg-ground hover:bg-subtle sm:px-5"
                [class]="focusOutline"
              >
                <span class="flex min-w-0 flex-1 basis-64 items-center gap-3">
                  <span
                    aria-hidden="true"
                    class="flex h-10 w-8 shrink-0 items-end justify-center rounded-xs border border-line bg-surface pb-1 font-mono text-xs text-muted"
                    >PDF</span
                  >
                  <span class="flex min-w-0 flex-col gap-0.5">
                    <span [id]="'name-' + document.id" class="font-bold wrap-anywhere">{{
                      document.fileName
                    }}</span>
                    <span class="text-sm text-muted">
                      {{ view() === 'TRASH' ? sizeAndUploader(document) : size(document.size) }}
                    </span>
                  </span>
                </span>
                @if (view() === 'TRASH') {
                  <span class="flex min-w-0 basis-64 flex-col gap-0.5 text-sm text-muted">
                    <span i18n>Discarded on {{ document.discardedAt | date: 'mediumDate' }}</span>
                    <span class="wrap-anywhere">{{ discardedBy(document) }}</span>
                    <span class="font-semibold text-ink" i18n
                      >Will be deleted after {{ deletedAfter(document) }}</span
                    >
                  </span>
                  @if (canEdit() || canDelete()) {
                    <span class="flex flex-none flex-wrap gap-2">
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
                  <span class="min-w-0 basis-48 text-sm wrap-anywhere">{{
                    uploader(document)
                  }}</span>
                  <span class="shrink-0 basis-30 text-sm text-muted">{{
                    uploadedAt(document)
                  }}</span>
                  <span class="shrink-0 basis-36">
                    @if (document.state === 'NEEDS_ATTENTION') {
                      <ui-status tone="attention" i18n>Duplicate?</ui-status>
                    } @else {
                      <ui-status tone="info" i18n>Received</ui-status>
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
  private readonly dialogs = inject(UiDialogs);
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

  protected readonly canEdit = computed(() => this.organizations.can('EDIT_DOCUMENTS'));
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
  protected readonly actionFailure = signal<string | null>(null);
  /** A restore or deletion is under way; one at a time. */
  protected readonly busy = signal(false);

  protected readonly emptyTitle = computed(() => {
    switch (this.view()) {
      case 'INBOX':
        return $localize`No documents yet`;
      case 'ATTENTION':
        return $localize`Nothing needs your attention`;
      case 'TRASH':
        return $localize`The trash is empty`;
    }
  });

  protected readonly emptyText = computed(() => {
    switch (this.view()) {
      case 'INBOX':
        return this.canEdit()
          ? $localize`Upload the first invoices. Each file becomes a document in the inbox; the original is archived.`
          : $localize`As soon as someone uploads documents, they appear here.`;
      case 'ATTENTION':
        return $localize`Documents that may be duplicates appear here.`;
      case 'TRASH':
        return $localize`Discarded documents stay here until the end of the following year and can be restored.`;
    }
  });

  // Counts the views chosen: an answer for an earlier one is not shown under a later one.
  private version = 0;
  private countsVersion = 0;

  constructor() {
    void this.reload();
    void this.loadCounts();
  }

  protected viewLabel(view: View): string {
    switch (view) {
      case 'INBOX':
        // Its own text: the audit log's "All" reads "Alles" in German, a view of documents "Alle".
        return $localize`:document view|All documents of the inbox:All`;
      case 'ATTENTION':
        return $localize`Needs attention`;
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
    this.actionFailure.set(null);
    void this.reload();
  }

  /** In decimal units, as file managers show them: 182 KB, 1.2 MB. */
  protected size(bytes: number): string {
    if (bytes >= 999_500) {
      return `${formatNumber(bytes / 1e6, this.locale, '1.0-1')} MB`;
    }
    return `${formatNumber(Math.max(1, Math.round(bytes / 1000)), this.locale, '1.0-0')} KB`;
  }

  protected uploader(document: DocumentSummary): string {
    return name(document.uploadedBy) ?? $localize`Former member`;
  }

  protected sizeAndUploader(document: DocumentSummary): string {
    const size = this.size(document.size);
    const uploader = name(document.uploadedBy);
    return uploader
      ? $localize`${size}:size: · uploaded by ${uploader}:name:`
      : $localize`${size}:size: · uploaded by a former member`;
  }

  protected discardedBy(document: DocumentSummary): string {
    const discarder = name(document.discardedBy);
    return discarder ? $localize`by ${discarder}:name:` : $localize`by a former member`;
  }

  /** Day and time, in the time zone of the other dates; the year only when it is not this one. */
  protected uploadedAt(document: DocumentSummary): string {
    const at = new Date(document.uploadedAt);
    const format =
      this.yearFormat.format(at) === this.thisYear ? this.dayAndTime : this.dayYearAndTime;
    return format.format(at);
  }

  /**
   * A discarded document is erased once the year after its discarding has ended, as the year is in
   * Germany then (ADR 0031): the last day it is kept.
   */
  protected deletedAfter(document: DocumentSummary): string {
    const discarded = new Date(document.discardedAt ?? document.uploadedAt);
    const year = Number(
      new Intl.DateTimeFormat('en', { timeZone: 'Europe/Berlin', year: 'numeric' }).format(
        discarded,
      ),
    );
    // Noon in UTC is the same day in every time zone the date is shown in.
    return formatDate(`${year + 1}-12-31T12:00:00Z`, 'mediumDate', this.locale, 'UTC');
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
    // Rechnum cannot tell a voucher from other files, so the member confirms this one is none:
    // vouchers are kept for eight years (§ 147 AO, ADR 0031).
    const size = this.size(document.size);
    const checksum = document.sha256.slice(0, 8);
    const confirmed = await this.dialogs.confirm({
      title: $localize`Delete “${document.fileName}:fileName:” for good?`,
      text: $localize`The file cannot be restored afterwards. Invoices and other vouchers must be kept for 8 years: only delete what is no voucher, such as a newsletter or a wrong file.`,
      note: $localize`The audit log keeps a note that this file existed (${size}:size:, checksum ${checksum}:checksum:…) and that you deleted it.`,
      confirmation: $localize`I confirm: this file is no voucher that must be kept.`,
      action: $localize`Delete for good`,
    });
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
    this.next.set(null);
    this.moreFailure.set(null);
    this.loadingMore.set(false);
    this.busy.set(false);
    this.listStatus.set($localize`Loading documents…`);
    try {
      const page = await firstValueFrom(this.list());
      if (this.outdated(version)) {
        return;
      }
      this.documents.set(page.documents);
      this.next.set(cursor(page.nextUploadedAt, page.nextId));
      this.failed.set(false);
      this.listStatus.set(
        page.documents.length === 0
          ? this.emptyTitle()
          : page.documents.length === 1
            ? $localize`1 document`
            : $localize`${page.documents.length}:count: documents`,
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

  private async loadCounts(): Promise<void> {
    // Only the latest answer counts: an earlier one may arrive after it.
    const version = ++this.countsVersion;
    const current = () => !this.destroyRef.destroyed && version === this.countsVersion;
    try {
      const counts = await firstValueFrom(this.api.countDocuments());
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
    return this.api.listDocuments(this.view(), before?.uploadedAt, before?.id, PAGE_SIZE);
  }

  private focus(id: string): void {
    afterNextRender(() => this.document.getElementById(id)?.focus(), { injector: this.injector });
  }

  private outdated(version: number): boolean {
    return this.destroyRef.destroyed || version !== this.version;
  }
}

function cursor(
  uploadedAt: string | null | undefined,
  id: string | null | undefined,
): Cursor | null {
  return uploadedAt && id ? { uploadedAt, id } : null;
}

/**
 * By name, or by email address for a current member without one. None for a member who has left or
 * whose account is deleted (GDPR, the backend's DocumentListing).
 */
function name(person: DocumentPerson | undefined): string | null {
  if (!person || (!person.firstName && !person.lastName && !person.email)) {
    return null;
  }
  return displayName({ ...person, email: person.email ?? '' });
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
