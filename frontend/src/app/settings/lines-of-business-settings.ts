import { HttpStatusCode } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Line, LinesOfBusiness, SettingsService } from '../api';
import { Organizations } from '../organization/organizations';
import { UiAlert, UiButton, UiFormField, UiIcon, UiInput, UiSelect } from '../ui';
import { FOCUS_OUTLINE, focusOnceDrawn } from '../ui/focus';
import { saveFailure } from './save-failure';

type Code = Line.CodeEnum;

/** rechnum's list, in the order the design canvas shows it. */
const CODES: Code[] = Object.values(Line.CodeEnum);

/** As the server takes at most (LinesOfBusinessSettings.MOST). */
const MOST = 30;

/** A line of business as kept: by its code, or in the organization's own words whatever the case. */
function key(line: Line): string {
  return line.code ?? `own:${(line.own ?? '').toLowerCase()}`;
}

/** The main one of lines as kept: its key, none without lines. */
function mainKeyOf(lines: LinesOfBusiness): string | null {
  return lines.main === null || lines.main === undefined ? null : key(lines.lines[lines.main]);
}

/** As written, so a change of the case alone is a change. */
function written(lines: Line[]): string {
  return lines.map((line) => line.code ?? `own:${line.own}`).join('|');
}

/**
 * What the organization earns its money with (#445, design canvas version 164,
 * "Einstellungen · Branchen"): the analysis needs it to put a cost on the right account. Several,
 * none required, from rechnum's list or in the organization's own words; with several, one is the
 * main line of business.
 */
@Component({
  selector: 'app-lines-of-business-settings',
  imports: [UiAlert, UiButton, UiFormField, UiIcon, UiInput, UiSelect],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="flex flex-col gap-5">
      @if (canEdit()) {
        <!-- rechnum's list as tiles of one width in columns, so it reads as a list to choose from. -->
        <div
          role="group"
          aria-labelledby="lines-heading"
          class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
        >
          @for (code of codes; track code) {
            <button
              type="button"
              class="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-md border bg-surface px-3 py-2 text-left text-sm font-semibold hover:bg-ground"
              [class]="tileOutline"
              [class.border-line]="!chosen(code)"
              [class.border-ink]="chosen(code)"
              [attr.aria-pressed]="chosen(code)"
              [attr.data-code]="code"
              (click)="toggle(code)"
            >
              <!-- The box of a checkbox: empty, or filled with a tick. -->
              <span
                aria-hidden="true"
                class="flex size-5 shrink-0 items-center justify-center rounded-sm border"
                [class.border-line-strong]="!chosen(code)"
                [class.border-ink]="chosen(code)"
                [class.bg-ink]="chosen(code)"
                [class.text-white]="chosen(code)"
              >
                @if (chosen(code)) {
                  <ui-icon name="check" [size]="14" />
                }
              </span>
              <span class="min-w-0 wrap-anywhere">{{ label(code) }}</span>
            </button>
          }
        </div>
        <div class="flex flex-col gap-3 border-t border-subtle pt-5">
          <form class="flex max-w-xl flex-col gap-2" (submit)="$event.preventDefault(); addOwn()">
            <ui-form-field
              label="Other line of business"
              i18n-label
              hint="If yours is missing above, describe it in your own words."
              i18n-hint
              [error]="ownError()"
            >
              <div class="flex gap-2">
                <input
                  uiInput
                  data-field="own"
                  maxlength="80"
                  placeholder="For example bicycle workshop"
                  i18n-placeholder
                  [value]="ownDraft()"
                  (input)="ownDraft.set($any($event.target).value); ownError.set(null)"
                />
                <button uiButton="secondary" type="submit" class="shrink-0" i18n>Add</button>
              </div>
            </ui-form-field>
          </form>
          @if (ownLines().length > 0) {
            <ul class="flex max-w-xl flex-col gap-2">
              @for (line of ownLines(); track line.own; let index = $index) {
                <li
                  class="flex min-h-12 items-center gap-3 rounded-md border border-ink bg-surface py-1 pr-1 pl-3 text-sm font-semibold"
                >
                  <ui-icon class="shrink-0" name="check" [size]="14" />
                  <span class="min-w-0 flex-1 wrap-anywhere">{{ line.own }}</span>
                  <button
                    uiButton="icon"
                    size="small"
                    type="button"
                    [attr.aria-label]="removeLabel(line.own ?? '')"
                    [attr.data-remove]="index"
                    (click)="remove(line, index)"
                  >
                    <ui-icon name="close" />
                  </button>
                </li>
              }
            </ul>
          }
        </div>
        <!-- With several, one is the main: the analysis weighs it first. With one, that one is it. -->
        @if (lines().length > 1) {
          <ui-form-field
            class="max-w-sm"
            label="Main line of business"
            i18n-label
            hint="What your company earns most with. The analysis weighs it first."
            i18n-hint
          >
            <select uiSelect data-field="main" (change)="main.set($any($event.target).value)">
              @for (line of lines(); track key(line)) {
                <option [value]="key(line)" [selected]="key(line) === mainKey()">
                  {{ name(line) }}
                </option>
              }
            </select>
          </ui-form-field>
        }
      } @else if (saved().lines.length > 0) {
        <ul class="flex flex-wrap gap-2">
          @for (line of saved().lines; track key(line); let index = $index) {
            <li
              class="inline-flex min-h-6 max-w-full items-center rounded-full border border-info-line bg-info-surface px-2.5 text-sm font-bold text-info-ink"
            >
              <span class="wrap-anywhere">
                {{ name(line) }}
                @if (index === saved().main && saved().lines.length > 1) {
                  · <ng-container i18n>Main line of business</ng-container>
                }
              </span>
            </li>
          }
        </ul>
      } @else {
        <p class="text-sm text-muted" i18n>No line of business given yet.</p>
      }
      @if (failure(); as message) {
        <ui-alert id="lines-failure" tabindex="-1">{{ message }}</ui-alert>
      }
      <!-- Said once Save was pressed with none, and gone as soon as one is chosen again. -->
      @if (noneLeft() && triedNone()) {
        <ui-alert id="lines-none" tabindex="-1">{{ oneNeeded }}</ui-alert>
      }
      <!-- The field's error, said at once: focus is on the field already, so its description is not
           read again. -->
      <span class="sr-only" role="alert">{{ ownError() }}</span>
      @if (canEdit()) {
        <div class="flex flex-wrap items-center justify-end gap-3">
          <!-- How many are chosen, on the left; none says what follows from that. -->
          <span class="mr-auto text-sm text-muted" data-chosen>
            @if (lines().length > 0) {
              <ng-container i18n>{{ lines().length }} chosen</ng-container>
            } @else if (noneLeft()) {
              {{ oneNeeded }}
            } @else {
              <ng-container i18n
                >No line of business chosen: the analysis then assigns without one.</ng-container
              >
            }
          </span>
          <span role="status" class="text-sm text-muted">
            @if (justSaved()) {
              <ng-container i18n>Saved.</ng-container>
            } @else if (announced(); as announcement) {
              <span class="sr-only">{{ announcement }}</span>
            }
          </span>
          <button uiButton="secondary" type="button" (click)="cancelled.emit()" i18n>Cancel</button>
          <button
            id="lines-save"
            uiButton
            type="button"
            [attr.aria-disabled]="!canSave() || null"
            (click)="save()"
            i18n
          >
            Save
          </button>
        </div>
      }
    </div>
  `,
})
export class LinesOfBusinessSettings {
  private readonly api = inject(SettingsService);
  private readonly organizations = inject(Organizations);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  /** As the server holds them when the page loaded. */
  readonly initial = input.required<LinesOfBusiness>();
  /** The lines of business as saved, after each save. */
  readonly updated = output<LinesOfBusiness>();
  /** Cancel pressed: the page closes the section, asking first while something is unsaved. */
  readonly cancelled = output();

  protected readonly codes = CODES;
  protected readonly key = key;
  protected readonly label = label;
  protected readonly tileOutline = FOCUS_OUTLINE;
  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  protected readonly saved = linkedSignal(() => this.initial());
  protected readonly lines = linkedSignal<Line[]>(() => this.saved().lines);
  protected readonly main = linkedSignal<string | null>(() => mainKeyOf(this.saved()));
  // The one named, while it is chosen; else the first, as the server takes it.
  protected readonly mainKey = computed(() => {
    const keys = this.lines().map(key);
    const main = this.main();
    return main !== null && keys.includes(main) ? main : (keys[0] ?? null);
  });
  protected readonly ownLines = computed(() => this.lines().filter((line) => !line.code));
  protected readonly ownDraft = signal('');
  protected readonly ownError = signal<string | null>(null);
  // Said to a screen reader: an own line of business added or removed shows only as a chip.
  protected readonly announced = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly justSaved = signal(false);
  protected readonly failure = signal<string | null>(null);
  /** None chosen where some were saved: at least one stays (#525). */
  protected readonly noneLeft = computed(
    () => this.lines().length === 0 && this.saved().lines.length > 0,
  );
  /** Save was pressed while none was chosen; any change of the lines takes it back. */
  protected readonly triedNone = linkedSignal(() => {
    this.lines();
    return false;
  });
  protected readonly oneNeeded = $localize`Choose at least one line of business: rechnum proposes the accounts by it.`;

  private readonly unchanged = computed(
    () =>
      written(this.lines()) === written(this.saved().lines) &&
      this.mainKey() === mainKeyOf(this.saved()),
  );
  protected readonly canSave = computed(() => !this.unchanged() && !this.saving());
  /** Whether something is chosen or typed that is not saved: leaving it then asks first. */
  readonly dirty = computed(() => !this.unchanged() || this.ownDraft().trim() !== '');

  /** Back to what is saved: what was chosen or typed goes, and with it what was said about it. */
  reset(): void {
    this.lines.set(this.saved().lines);
    this.main.set(mainKeyOf(this.saved()));
    this.ownDraft.set('');
    this.ownError.set(null);
    this.announced.set(null);
    this.justSaved.set(false);
    this.failure.set(null);
  }

  protected chosen(code: Code): boolean {
    return this.lines().some((line) => line.code === code);
  }

  protected toggle(code: Code): void {
    if (!this.chosen(code) && this.full()) {
      return;
    }
    this.lines.update((lines) =>
      this.chosen(code) ? lines.filter((line) => line.code !== code) : [...lines, { code }],
    );
    this.changed(null);
  }

  /** Its button goes with it: focus goes to the next own one, else the one before, else the field. */
  protected remove(line: Line, index: number): void {
    this.lines.update((lines) => lines.filter((each) => key(each) !== key(line)));
    this.changed($localize`${line.own ?? ''}:line: removed.`);
    const left = this.ownLines().length;
    focusOnceDrawn(
      this.host,
      left > 0 ? `[data-remove="${Math.min(index, left - 1)}"]` : '[data-field="own"]',
      this.injector,
    );
  }

  // At most as many as the server takes: said where the person adds, not first when saving.
  private full(): boolean {
    if (this.lines().length < MOST) {
      return false;
    }
    this.sayError($localize`At most ${MOST}:most: lines of business.`);
    return true;
  }

  private changed(announcement: string | null): void {
    this.justSaved.set(false);
    this.announced.set(announcement);
  }

  // Emptied first, so the same error said twice is said again.
  private sayError(error: string): void {
    this.ownError.set(null);
    afterNextRender(() => this.ownError.set(error), { injector: this.injector });
    focusOnceDrawn(this.host, '[data-field="own"]', this.injector);
  }

  /** Several ways of writing one line of business are one; words that name a listed one choose it. */
  protected addOwn(): void {
    const own = this.ownDraft().trim().replace(/\s+/g, ' ');
    if (!own) {
      this.sayError($localize`Please describe the line of business.`);
      return;
    }
    const listed = CODES.find((code) => label(code).toLowerCase() === own.toLowerCase());
    const line: Line = listed ? { code: listed } : { own };
    if (this.lines().some((each) => key(each) === key(line))) {
      this.sayError($localize`This line of business is chosen already.`);
      return;
    }
    if (this.full()) {
      return;
    }
    this.lines.update((lines) => [...lines, line]);
    this.ownDraft.set('');
    this.changed($localize`${this.name(line)}:line: added.`);
  }

  protected readonly name = lineName;

  protected removeLabel(own: string): string {
    return $localize`Remove ${own}:line:`;
  }

  protected async save(): Promise<void> {
    if (!this.canSave()) {
      return;
    }
    const lines = this.lines();
    const main = this.mainKey();
    // At least one stays, as the setup requires one (#525): the account assignment proposes accounts by them.
    if (this.noneLeft()) {
      this.triedNone.set(true);
      focusOnceDrawn(this.host, '#lines-none', this.injector);
      return;
    }
    this.saving.set(true);
    this.failure.set(null);
    try {
      const saved = await firstValueFrom(
        this.api.changeLinesOfBusiness({
          lines,
          main: main === null ? null : lines.map(key).indexOf(main),
        }),
      );
      if (this.destroyRef.destroyed) {
        return;
      }
      // Changed again while it was saved: kept, to be saved in turn, not dropped for the answer.
      const edited = this.lines();
      const editedMain = this.main();
      const again = written(edited) !== written(lines) || this.mainKey() !== main;
      this.saved.set(saved);
      if (again) {
        this.lines.set(edited);
        this.main.set(editedMain);
      }
      this.justSaved.set(!again);
      this.updated.emit(saved);
    } catch (error) {
      const { message, refused } = await saveFailure(error, this.organizations, {
        // None sent, as one may where it had none when the page loaded: the server keeps one too.
        [HttpStatusCode.BadRequest]:
          lines.length === 0
            ? this.oneNeeded
            : $localize`These lines of business were not accepted: each at most once, in up to 80 characters.`,
      });
      if (this.destroyRef.destroyed) {
        return;
      }
      this.failure.set(message);
      if (refused) {
        focusOnceDrawn(this.host, '#lines-failure', this.injector);
      }
    } finally {
      this.saving.set(false);
    }
  }
}

/** A line of business in the user's language: rechnum's name for a listed one, else as written. */
export function lineName(line: Line): string {
  return line.code ? label(line.code) : (line.own ?? '');
}

/** A listed line of business in the user's language. */
function label(code: Code): string {
  switch (code) {
    case 'RETAIL':
      return $localize`:line of business:Retail`;
    case 'WHOLESALE':
      return $localize`:line of business:Wholesale`;
    case 'ONLINE_RETAIL':
      return $localize`:line of business:Online retail`;
    case 'CRAFTS':
      return $localize`:line of business:Crafts`;
    case 'CONSTRUCTION':
      return $localize`:line of business:Construction`;
    case 'HOSPITALITY':
      return $localize`:line of business:Hospitality`;
    case 'IT_AND_SOFTWARE':
      return $localize`:line of business:IT and software`;
    case 'CONSULTING':
      return $localize`:line of business:Consulting`;
    case 'LEGAL_AND_TAX_ADVICE':
      return $localize`:line of business:Legal and tax advice`;
    case 'HEALTH_AND_CARE':
      return $localize`:line of business:Health and care`;
    case 'MANUFACTURING':
      return $localize`:line of business:Manufacturing and industry`;
    case 'TRANSPORT_AND_LOGISTICS':
      return $localize`:line of business:Transport and logistics`;
    case 'REAL_ESTATE':
      return $localize`:line of business:Real estate`;
    case 'MARKETING_AND_MEDIA':
      return $localize`:line of business:Marketing and media`;
    case 'EDUCATION':
      return $localize`:line of business:Education`;
    case 'AGRICULTURE':
      return $localize`:line of business:Agriculture`;
    case 'NON_PROFIT':
      return $localize`:line of business:Association or non-profit`;
  }
}
