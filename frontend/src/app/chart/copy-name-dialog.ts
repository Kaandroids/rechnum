import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ROUND_OVERLAY, UiAlert, UiButton, UiFormField, UiIcon, UiInput } from '../ui';

export interface CopyNameData {
  /** A copy of a chart, by its name, or a new name for a copy. */
  mode: 'copy' | 'rename';
  /** The chart copied, or the copy renamed. */
  of: string;
  name: string;
  /** The standards to copy from, when a person chooses which; the first offered is chosen at first. */
  standards?: readonly { chart: string; name: string; offered: boolean }[];
  /** Saves the name, of a copy of the standard chosen; true once saved, otherwise what to say. */
  save: (name: string, chart?: string) => Promise<true | string>;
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
        @if (data.standards; as standards) {
          <fieldset class="flex flex-col gap-2">
            <legend class="mb-2 text-sm font-bold" i18n>Which chart do you copy?</legend>
            @for (standard of standards; track standard.chart) {
              <label
                class="flex items-center gap-3 rounded-md border px-4 py-3"
                [class.border-ink]="chosen() === standard.chart"
                [class.border-line]="chosen() !== standard.chart"
                [class.cursor-pointer]="standard.offered"
                [class.bg-ground]="!standard.offered"
              >
                <input
                  type="radio"
                  name="standard"
                  class="accent-ink"
                  [value]="standard.chart"
                  [checked]="chosen() === standard.chart"
                  [disabled]="!standard.offered"
                  (change)="choose(standard)"
                />
                <span class="flex-1 font-bold" [class.text-muted]="!standard.offered">{{
                  standard.name
                }}</span>
                @if (!standard.offered) {
                  <span class="text-xs font-bold text-muted" i18n>Coming soon</span>
                }
              </label>
            }
          </fieldset>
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
    this.data.mode === 'rename'
      ? $localize`Rename the copy`
      : this.data.standards
        ? $localize`Copy a chart`
        : $localize`Copy ${this.data.of}:chart:`;
  protected readonly subtitle =
    this.data.mode === 'copy'
      ? $localize`A copy you adapt. Corrections of rechnum reach the accounts you do not change.`
      : $localize`Only its name changes.`;
  protected readonly action = this.data.mode === 'copy' ? $localize`Copy` : $localize`Rename`;
  protected readonly name = signal(this.data.name);
  protected readonly chosen = signal(
    this.data.standards?.find((standard) => standard.offered)?.chart ?? null,
  );
  protected readonly tried = signal(false);
  protected readonly saving = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly error = computed(() =>
    this.tried() && !this.name().trim() ? $localize`Please give a name.` : null,
  );

  /** Another standard: the name follows it while the person has not given one of their own. */
  protected choose(standard: { chart: string; name: string }): void {
    const before = this.data.standards?.find((each) => each.chart === this.chosen());
    if (before && this.name() === $localize`${before.name}:chart: – copy`) {
      this.name.set($localize`${standard.name}:chart: – copy`);
    }
    this.chosen.set(standard.chart);
  }

  protected async submit(): Promise<void> {
    if (this.saving()) {
      return;
    }
    this.tried.set(true);
    if (this.error()) {
      return;
    }
    this.saving.set(true);
    const outcome = await this.data.save(this.name().trim(), this.chosen() ?? undefined);
    this.saving.set(false);
    if (outcome === true) {
      this.ref.close();
    } else {
      this.failure.set(outcome);
    }
  }
}
