import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  Injectable,
  Injector,
  Signal,
  signal,
  TemplateRef,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { UiButton } from './button';
import { UiIcon } from './icon';
import { IconName } from './icons';
import { TONE_ICONS } from './tone';

/**
 * Dangerous: remove, revoke, leave. Consequential: release, make someone an owner. Warning: the
 * action would drop work under way, so staying is the main choice, such as leaving while files
 * upload.
 */
export type ConfirmTone = 'danger' | 'consequential' | 'warning';

interface CommonOptions {
  /** A question, such as "Remove Lea Koch?". */
  title: string;
  /** The consequence in one sentence. */
  text: string;
  /** Named like the button that opened the dialog, such as "Remove". */
  action: string;
  /** A further detail in smaller print, such as what a record keeps of it. */
  note?: string;
  /**
   * A statement the user ticks before the action can be taken, for what rechnum cannot check itself,
   * such as "This file is no voucher that must be kept."
   */
  confirmation?: string;
  /** What the action is taken on, such as the file to delete, with what tells it apart. */
  items?: { name: string; detail: string }[];
  /** True once the question no longer stands, such as the uploads it warns of being done: the
   * dialog then closes as if the action was chosen. */
  moot?: Signal<boolean>;
}

/** A warning names its safe choice, the main button, such as "Keep uploading"; the others say Cancel. */
export type ConfirmOptions =
  | (CommonOptions & { tone?: 'danger' | 'consequential'; stay?: never })
  | (CommonOptions & { tone: 'warning'; stay: string });

type ConfirmData = CommonOptions & { id: string; tone: ConfirmTone; stay?: string };

let nextId = 0;

// The header names the tone by color and by shape: red and green look alike with deuteranopia.
const HEADER: Record<ConfirmTone, { classes: string; mark: string; icon: IconName }> = {
  danger: {
    classes: 'border-danger-line bg-danger-surface',
    mark: 'text-danger',
    icon: TONE_ICONS.danger,
  },
  consequential: {
    classes: 'border-info-line bg-info-surface',
    mark: 'text-accent',
    icon: TONE_ICONS.info,
  },
  warning: {
    classes: 'border-attention-line bg-attention-surface',
    mark: 'text-attention-mark',
    icon: TONE_ICONS.attention,
  },
};

/**
 * The round corners of an overlay that scrolls itself: clipped, so its scrollbar does not square
 * them off (#324). The clip would cut a shadow too, so that goes on the pane around it,
 * `ROUND_OVERLAY_PANE`, given as the dialog's `panelClass`.
 */
export const ROUND_OVERLAY = '[clip-path:inset(0_round_var(--radius-lg))]';
export const ROUND_OVERLAY_PANE = ['rounded-lg', 'shadow-card'];

@Component({
  selector: 'ui-confirm-dialog',
  imports: [UiButton, UiIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Three parts as agreed on the design canvas ("Dialoge · S2"): a header in the tone's color, the
  // content, and the buttons. 600px wide (#324), so a file name rarely breaks; on small or zoomed
  // screens it keeps a 16px gutter and scrolls as a whole: pinned, the title and the buttons would
  // leave no room for the content at 400 % zoom, and the buttons stay within the scrolling area for
  // the keyboard.
  host: {
    class:
      'flex w-150 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] flex-col overflow-y-auto ' +
      `bg-surface ${ROUND_OVERLAY}`,
  },
  template: `
    <div class="flex items-center gap-3 border-b py-3 pr-3 pl-6" [class]="header.classes">
      <span
        class="flex size-9 shrink-0 items-center justify-center rounded-md bg-surface"
        [class]="header.mark"
      >
        <ui-icon [name]="header.icon" [size]="20" />
      </span>
      <h2
        [id]="data.id + '-title'"
        class="min-w-0 flex-1 font-display text-xl font-extrabold wrap-anywhere"
      >
        {{ data.title }}
      </h2>
      <button
        uiButton="icon"
        size="small"
        type="button"
        aria-label="Close"
        i18n-aria-label
        (click)="ref.close(false)"
      >
        <ui-icon name="close" [size]="16" />
      </button>
    </div>
    <div class="flex flex-col gap-3.5 px-6 py-5">
      <p [id]="data.id + '-text'">{{ data.text }}</p>
      @if (data.items?.length) {
        <ul
          [id]="data.id + '-items'"
          class="flex flex-col gap-2 rounded-md border border-line bg-ground px-3.5 py-3"
        >
          @for (item of data.items; track $index) {
            <li class="flex items-center gap-3">
              <ui-icon class="shrink-0 text-muted" name="document" [size]="18" />
              <span class="flex min-w-0 flex-col">
                <span class="font-bold wrap-anywhere">{{ item.name }}</span>
                <span class="text-xs text-muted">{{ item.detail }}</span>
              </span>
            </li>
          }
        </ul>
      }
      @if (data.note) {
        <p class="flex gap-2 text-sm text-muted">
          <ui-icon class="mt-0.5 shrink-0" name="info" [size]="16" />
          <span class="wrap-anywhere">{{ data.note }}</span>
        </p>
      }
      @if (data.confirmation) {
        <label
          class="flex cursor-pointer items-start gap-2.5 rounded-md border border-line px-3.5 py-3 text-sm font-semibold"
        >
          <input
            type="checkbox"
            class="mt-px size-4.5 shrink-0 accent-ink"
            [checked]="confirmed()"
            (change)="confirmed.set($any($event.target).checked)"
          />
          <span>{{ data.confirmation }}</span>
        </label>
      }
    </div>
    <div class="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-3.5">
      @if (data.tone === 'warning') {
        <button uiButton="secondary" type="button" (click)="ref.close(true)">
          {{ data.action }}
        </button>
        <!-- Staying is the main choice, and focus starts on it. -->
        <button uiButton="primary" type="button" data-initial-focus (click)="ref.close(false)">
          {{ data.stay }}
        </button>
      } @else {
        <!-- Focus starts here, on the safe choice, even below a confirmation to tick. -->
        <button
          uiButton="secondary"
          type="button"
          data-initial-focus
          (click)="ref.close(false)"
          i18n
        >
          Cancel
        </button>
        <button
          [uiButton]="data.tone === 'consequential' ? 'primary' : 'danger'"
          type="button"
          [disabled]="data.confirmation && !confirmed()"
          (click)="ref.close(true)"
        >
          {{ data.action }}
        </button>
      }
    </div>
  `,
})
export class UiConfirmDialog {
  protected readonly data = inject<ConfirmData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  protected readonly confirmed = signal(false);
  protected readonly header = HEADER[this.data.tone];
}

interface InformData {
  id: string;
  title: string;
  body: TemplateRef<unknown>;
}

/**
 * Explains something and asks for nothing: the same three parts as the confirm dialog, in the
 * info tone, with one button that closes it.
 */
@Component({
  selector: 'ui-inform-dialog',
  imports: [NgTemplateOutlet, UiButton, UiIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex w-120 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] flex-col overflow-y-auto ' +
      `bg-surface ${ROUND_OVERLAY}`,
  },
  template: `
    <div class="flex items-center gap-3 border-b py-3 pr-3 pl-6" [class]="header.classes">
      <span
        class="flex size-9 shrink-0 items-center justify-center rounded-md bg-surface"
        [class]="header.mark"
      >
        <ui-icon [name]="header.icon" [size]="20" />
      </span>
      <h2
        [id]="data.id + '-title'"
        class="min-w-0 flex-1 font-display text-xl font-extrabold wrap-anywhere"
      >
        {{ data.title }}
      </h2>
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
    <div class="px-6 py-5">
      <ng-container *ngTemplateOutlet="data.body" />
    </div>
    <div class="flex justify-end border-t border-line px-6 py-3.5">
      <button uiButton="primary" type="button" data-initial-focus (click)="ref.close()" i18n>
        Got it
      </button>
    </div>
  `,
})
export class UiInformDialog {
  protected readonly data = inject<InformData>(DIALOG_DATA);
  protected readonly ref = inject(DialogRef);
  protected readonly header = HEADER.consequential;
}

/**
 * Asks before every action that cannot be undone. The CDK dialog traps focus, closes on Esc and on a
 * click outside, and returns focus to the button that opened it.
 */
@Injectable({ providedIn: 'root' })
export class UiDialogs {
  private readonly dialog = inject(Dialog);
  private readonly injector = inject(Injector);

  /**
   * Resolves true only when the user picks the action; Esc, Cancel, the close button and a click
   * outside resolve false; `moot` turning true resolves true.
   */
  confirm(options: ConfirmOptions): Promise<boolean> {
    const id = `ui-dialog-${nextId++}`;
    const ref = this.dialog.open<boolean, ConfirmData, UiConfirmDialog>(UiConfirmDialog, {
      data: { ...options, tone: options.tone ?? 'danger', id },
      role: 'alertdialog',
      // The CDK also hides the page behind with aria-hidden; aria-modal is what the alertdialog
      // pattern expects, and some screen readers rely on it alone.
      ariaModal: true,
      ariaLabelledBy: `${id}-title`,
      // What it acts on is read out with the consequence: deleting for good names its file only there.
      ariaDescribedBy: options.items?.length ? `${id}-text ${id}-items` : `${id}-text`,
      autoFocus: '[data-initial-focus]',
      restoreFocus: true,
      backdropClass: 'bg-ink/45',
      panelClass: ROUND_OVERLAY_PANE,
      // The component sizes itself; the CDK would otherwise cap the pane at 80vw.
      maxWidth: 'none',
    });
    const moot = options.moot;
    if (moot) {
      const watching = effect(
        () => {
          if (moot()) {
            ref.close(true);
          }
        },
        { injector: this.injector },
      );
      ref.closed.subscribe(() => watching.destroy());
    }
    return firstValueFrom(ref.closed).then((result) => result === true);
  }

  /**
   * Explains something, such as what the marks of a page mean; resolves once it is closed. It closes
   * with `owner` too, such as the window it explains, so it never outlives what it is about.
   */
  async inform(title: string, body: TemplateRef<unknown>, owner: DestroyRef): Promise<void> {
    const id = `ui-dialog-${nextId++}`;
    const ref = this.dialog.open<void, InformData, UiInformDialog>(UiInformDialog, {
      data: { title, body, id },
      ariaModal: true,
      ariaLabelledBy: `${id}-title`,
      autoFocus: '[data-initial-focus]',
      restoreFocus: true,
      backdropClass: 'bg-ink/45',
      panelClass: ROUND_OVERLAY_PANE,
      maxWidth: 'none',
    });
    const stop = owner.onDestroy(() => ref.close());
    await firstValueFrom(ref.closed);
    stop();
  }
}
