import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ROUND_OVERLAY, UiAlert, UiButton, UiFormField, UiIcon, UiInput } from '../ui';

export interface CopyNameData {
  /** A copy of a chart, by its name, or a new name for a copy. */
  mode: 'copy' | 'rename';
  /** The chart copied, or the copy renamed. */
  of: string;
  name: string;
  /** Saves the name; true once saved, otherwise what to say in the dialog. */
  save: (name: string) => Promise<true | string>;
}

/**
 * A name for a copy of a chart (#457, design canvas version 182): when a chart is copied, or a copy renamed. A name once
 * among the copies, which the server checks.
 */
@Component({
  selector: 'app-copy-name-dialog',
  imports: [UiAlert, UiButton, UiFormField, UiIcon, UiInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex w-120 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] flex-col overflow-y-auto ' +
      `bg-surface ${ROUND_OVERLAY}`,
  },
  template: `
    <form class="flex flex-col" novalidate (submit)="$event.preventDefault(); submit()">
      <div class="flex items-start gap-3 border-b border-line py-3 pr-3 pl-6">
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id="copy-name-dialog-title" class="font-display text-xl font-extrabold wrap-anywhere">
            {{ title }}
          </h2>
          <p class="text-sm text-muted">{{ subtitle }}</p>
        </div>
        <button
          uiButton="icon"
          size="small"
          type="button"
          aria-label="Close"
          i18n-aria-label
          (click)="ref.close()"
        >
          <ui-icon name="close" [size]="16" />
        </button>
      </div>
      <div class="flex flex-col gap-4 px-6 py-5">
        @if (failure(); as failure) {
          <ui-alert>{{ failure }}</ui-alert>
        }
        <ui-form-field label="Name" i18n-label [required]="true" [error]="error()">
          <input
            uiInput
            aria-required="true"
            data-initial-focus
            data-field="copy-name"
            maxlength="80"
            [value]="name()"
            (input)="name.set($any($event.target).value); failure.set(null)"
          />
        </ui-form-field>
      </div>
      <div class="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-3.5">
        <button uiButton="secondary" type="button" (click)="ref.close()" i18n>Cancel</button>
        <button uiButton="primary" type="submit" [attr.aria-disabled]="saving() || null">
          {{ action }}
        </button>
      </div>
    </form>
  `,
})
export class CopyNameDialog {
  protected readonly data = inject<CopyNameData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<void>>(DialogRef);

  protected readonly title =
    this.data.mode === 'copy' ? $localize`Copy ${this.data.of}:chart:` : $localize`Rename the copy`;
  protected readonly subtitle =
    this.data.mode === 'copy'
      ? $localize`A copy you adapt. Corrections of rechnum reach the accounts you do not change.`
      : $localize`Only its name changes.`;
  protected readonly action = this.data.mode === 'copy' ? $localize`Copy` : $localize`Rename`;
  protected readonly name = signal(this.data.name);
  protected readonly tried = signal(false);
  protected readonly saving = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly error = computed(() =>
    this.tried() && !this.name().trim() ? $localize`Please give a name.` : null,
  );

  protected async submit(): Promise<void> {
    if (this.saving()) {
      return;
    }
    this.tried.set(true);
    if (this.error()) {
      return;
    }
    this.saving.set(true);
    const outcome = await this.data.save(this.name().trim());
    this.saving.set(false);
    if (outcome === true) {
      this.ref.close();
    } else {
      this.failure.set(outcome);
    }
  }
}
