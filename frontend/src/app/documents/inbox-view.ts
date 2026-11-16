import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  LOCALE_ID,
  output,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { UiAlert, UiButton, UiHeading, UiIcon, UiSegment, UiSegmented, UiStatus } from '../ui';
import { StatusTone } from '../ui/status';
import { FOCUS_OUTLINE } from '../ui/focus';
import { fileSize } from './file-size';
import { InboxDocument, InboxState, InboxTab } from './inbox-state';

const TABS: readonly InboxTab[] = ['inbox', 'attention', 'trash'];

/**
 * The documents taken in (ADR 0031): one list, with the documents in doubt and the trash as views
 * of it. Draws the state it is given (ADR 0029); opening a document, changing the view and trying
 * again are left to the container.
 */
@Component({
  selector: 'app-inbox-view',
  imports: [
    DatePipe,
    RouterLink,
    UiAlert,
    UiButton,
    UiHeading,
    UiIcon,
    UiSegment,
    UiSegmented,
    UiStatus,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-6' },
  template: `
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div class="flex max-w-2xl min-w-0 flex-1 basis-80 flex-col gap-2">
        <h1 uiHeading i18n>Inbox</h1>
        <p class="text-muted" i18n>
          Every document uploaded for {{ state().organizationName }}. The original is archived as it
          was uploaded.
        </p>
      </div>
      @if (state().canUpload) {
        <a uiButton routerLink="/documents/upload">
          <ui-icon [path]="uploadIcon" />
          <ng-container i18n>Upload documents</ng-container>
        </a>
      }
    </div>

    <ui-segmented label="View" i18n-label>
      @for (tab of tabs; track tab) {
        <button [uiSegment]="state().tab === tab" (click)="tabChange.emit(tab)">
          {{ tabLabel(tab) }}
          @if (state().counts; as counts) {
            <span class="font-mono text-xs text-muted">{{ counts[tab] }}</span>
          }
        </button>
      }
    </ui-segmented>

    <section
      aria-labelledby="documents-heading"
      class="overflow-hidden rounded-lg border border-subtle bg-surface"
    >
      <h2 #heading id="documents-heading" tabindex="-1" class="sr-only">
        {{ tabLabel(state().tab) }}
      </h2>
      <!-- On the page from the start: a live region that appears with its text is often not read. -->
      <p role="status" class="sr-only">{{ announcement() }}</p>
      @if (state().failure; as failure) {
        <div class="flex flex-col items-start gap-3 p-6">
          <ui-alert class="self-stretch">{{ failure }}</ui-alert>
          <button uiButton="secondary" size="small" type="button" (click)="tryAgain(heading)" i18n>
            Try again
          </button>
        </div>
      } @else if (state().documents; as documents) {
        @if (documents.length === 0) {
          <p class="p-6 text-muted">{{ emptyText() }}</p>
        } @else {
          <!-- Narrow screens: one card per document instead of columns that would not fit. -->
          <ul class="sm:hidden">
            @for (document of documents; track document.id) {
              <li class="flex flex-col gap-2 border-t border-subtle px-4 py-3.5 first:border-t-0">
                <button
                  type="button"
                  aria-haspopup="dialog"
                  class="text-left font-bold wrap-anywhere underline decoration-line underline-offset-4"
                  [class]="focusOutline"
                  (click)="open.emit(document.id)"
                >
                  {{ document.fileName }}
                </button>
                <span class="text-sm text-muted"
                  >{{ document.uploadedBy }} · {{ document.uploadedAt | date: 'short' }} ·
                  {{ size(document) }}</span
                >
                <ui-status class="self-start" [tone]="statusTone(document)">{{
                  statusLabel(document)
                }}</ui-status>
              </li>
            }
          </ul>
          <div class="hidden overflow-x-auto sm:block">
            <table class="w-full min-w-160 text-left text-sm">
              <thead>
                <tr class="bg-ground font-mono text-xs tracking-widest text-muted uppercase">
                  <th scope="col" class="px-5 py-3 font-normal" i18n>Document</th>
                  <th scope="col" class="px-3 py-3 font-normal" i18n>Uploaded by</th>
                  <th scope="col" class="px-3 py-3 font-normal" i18n>On</th>
                  <th scope="col" class="px-5 py-3 font-normal" i18n>Status</th>
                </tr>
              </thead>
              <tbody>
                @for (document of documents; track document.id) {
                  <tr class="border-t border-subtle">
                    <td class="px-5 py-3.5">
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        class="flex items-center gap-3 text-left"
                        [class]="focusOutline"
                        (click)="open.emit(document.id)"
                      >
                        <span
                          aria-hidden="true"
                          class="flex h-10 w-8 shrink-0 items-end justify-center rounded-sm border border-line bg-surface pb-1 font-mono text-xs text-muted"
                          >PDF</span
                        >
                        <span class="flex min-w-0 flex-col gap-0.5">
                          <span
                            class="font-bold wrap-anywhere underline decoration-line underline-offset-4"
                            >{{ document.fileName }}</span
                          >
                          <span class="text-xs text-muted">{{ size(document) }}</span>
                        </span>
                      </button>
                    </td>
                    <td class="px-3 py-3.5 wrap-anywhere">{{ document.uploadedBy }}</td>
                    <td class="px-3 py-3.5 font-mono text-xs whitespace-nowrap text-muted">
                      {{ document.uploadedAt | date: 'short' }}
                    </td>
                    <td class="px-5 py-3.5">
                      <ui-status [tone]="statusTone(document)">{{
                        statusLabel(document)
                      }}</ui-status>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      } @else {
        <p class="p-6 text-muted" i18n>Loading documents…</p>
      }
    </section>
  `,
})
export class InboxView {
  readonly state = input.required<InboxState>();
  readonly tabChange = output<InboxTab>();
  /** The id of the document to open. */
  readonly open = output<string>();
  readonly retry = output();

  private readonly locale = inject(LOCALE_ID);
  protected readonly tabs = TABS;
  protected readonly focusOutline = FOCUS_OUTLINE;
  protected readonly uploadIcon = 'M8 13V5M4.5 8.5L8 5l3.5 3.5M3 2.5h10';

  protected readonly emptyText = computed(() => {
    switch (this.state().tab) {
      case 'inbox':
        return this.state().canUpload
          ? $localize`No documents yet. Upload the first invoices to get started.`
          : $localize`No documents yet.`;
      case 'attention':
        return $localize`Nothing needs your attention.`;
      case 'trash':
        return $localize`The trash is empty.`;
    }
  });

  /** What screen readers are told when the list changes; the failure is an alert of its own. */
  protected readonly announcement = computed(() => {
    const { failure, documents } = this.state();
    if (failure) {
      return '';
    }
    if (!documents) {
      return $localize`Loading documents…`;
    }
    if (documents.length === 0) {
      return this.emptyText();
    }
    return documents.length === 1
      ? $localize`1 document`
      : $localize`${documents.length}:count: documents`;
  });

  /** The button goes away with the failure: focus moves to the list's heading, not to the page. */
  protected tryAgain(heading: HTMLElement): void {
    heading.focus();
    this.retry.emit();
  }

  protected tabLabel(tab: InboxTab): string {
    switch (tab) {
      case 'inbox':
        return $localize`:inbox view|All documents:All`;
      case 'attention':
        return $localize`Needs attention`;
      case 'trash':
        return $localize`Trash`;
    }
  }

  protected size(document: InboxDocument): string {
    return fileSize(document.size, this.locale);
  }

  protected statusLabel(document: InboxDocument): string {
    switch (document.state) {
      case 'RECEIVED':
        return $localize`Received`;
      case 'NEEDS_ATTENTION':
        return document.doubt === 'DUPLICATE'
          ? $localize`Possible duplicate`
          : $localize`Needs attention`;
      case 'DISCARDED':
        return $localize`In the trash`;
    }
  }

  protected statusTone(document: InboxDocument): StatusTone {
    switch (document.state) {
      case 'RECEIVED':
        return 'info';
      case 'NEEDS_ATTENTION':
        return 'attention';
      case 'DISCARDED':
        return 'quiet';
    }
  }
}
