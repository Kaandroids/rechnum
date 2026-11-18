import { computed, inject, Injectable, Signal, signal } from '@angular/core';
import { UiDialogs } from '../ui';

/** A file being uploaded or waiting to be, as the warning lists it. */
export interface UploadUnderWay {
  name: string;
  detail: string;
}

/**
 * The files the upload page still has to send, for whoever is about to end it: switching the
 * organization or leaving the page drops them (design canvas "Warnung beim Hochladen", W1).
 */
@Injectable({ providedIn: 'root' })
export class UploadsUnderWay {
  private readonly dialogs = inject(UiDialogs);
  private readonly source = signal<Signal<UploadUnderWay[]> | null>(null);
  readonly files = computed(() => this.source()?.() ?? []);

  /** Called by the upload page with its files under way, and with null once it ends. */
  watch(files: Signal<UploadUnderWay[]> | null): void {
    this.source.set(files);
  }

  /**
   * Asks before work under way is dropped, by a switch to `organization` or, without one, by
   * leaving the page. True when nothing is under way or the member goes on anyway.
   */
  async mayLeave(organization?: string): Promise<boolean> {
    const files = this.files();
    if (files.length === 0) {
      return true;
    }
    const goOn = await this.dialogs.confirm({
      tone: 'warning',
      title:
        files.length === 1
          ? $localize`1 file is still being uploaded`
          : $localize`${files.length}:count: files are still being uploaded`,
      text: organization
        ? files.length === 1
          ? $localize`If you switch to “${organization}:organization:” now, it will not be uploaded.`
          : $localize`If you switch to “${organization}:organization:” now, they will not be uploaded.`
        : files.length === 1
          ? $localize`If you leave the page now, it will not be uploaded.`
          : $localize`If you leave the page now, they will not be uploaded.`,
      items: files,
      note: $localize`What is in the inbox already stays there.`,
      action: organization ? $localize`Switch anyway` : $localize`Leave anyway`,
      stay: $localize`Keep uploading`,
    });
    // Asked once: the switch or navigation that follows does not ask again.
    if (goOn) {
      this.source.set(null);
    }
    return goOn;
  }
}
