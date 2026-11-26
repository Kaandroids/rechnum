import { HttpStatusCode } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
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

/** A line of business as kept: by its code, or in the organization's own words. */
function key(line: Line): string {
  return line.code ?? `own:${(line.own ?? '').toLowerCase()}`;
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
    <section
      aria-labelledby="lines-heading"
      class="flex flex-col rounded-lg border border-subtle bg-surface"
    >
      <div class="flex flex-col gap-1 border-b border-subtle px-5 py-4 sm:px-6">
        <h2 id="lines-heading" class="font-display text-xl font-extrabold" i18n>
          Lines of business
        </h2>
        <p class="max-w-2xl text-sm text-muted" i18n>
          What your company earns its money with. The analysis needs it to assign invoices to the
          right account (SKR 03 or 04). Choose all that apply.
        </p>
      </div>
      <div class="flex flex-col gap-5 px-5 py-5 sm:px-6">
        @if (canEdit()) {
          <div role="group" aria-labelledby="lines-heading" class="flex flex-wrap gap-2">
            @for (code of codes; track code) {
              <button
                type="button"
                class="inline-flex h-9 max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold"
                [class]="chipOutline"
                [class.border-line-strong]="!chosen(code)"
                [class.bg-surface]="!chosen(code)"
                [class.border-ink]="chosen(code)"
                [class.bg-ink]="chosen(code)"
                [class.text-white]="chosen(code)"
                [attr.aria-pressed]="chosen(code)"
                [attr.data-code]="code"
                (click)="toggle(code)"
              >
                @if (chosen(code)) {
                  <ui-icon name="check" [size]="14" />
                }
                {{ label(code) }}
              </button>
            }
            @for (line of ownLines(); track line.own) {
              <span
                class="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border border-ink bg-ink py-1 pr-1 pl-3.5 text-sm font-semibold text-white"
              >
                <ui-icon class="shrink-0" name="check" [size]="14" />
                <span class="wrap-anywhere">{{ line.own }}</span>
                <button
                  type="button"
                  class="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-night-raised"
                  [class]="chipOutline"
                  [attr.aria-label]="removeLabel(line.own ?? '')"
                  (click)="remove(line)"
                >
                  <ui-icon name="close" [size]="14" />
                </button>
              </span>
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
      </div>
      @if (canEdit()) {
        <div
          class="flex flex-wrap items-center justify-end gap-3 rounded-b-lg border-t border-subtle bg-ground px-5 py-3 sm:px-6"
        >
          <span role="status" class="text-sm text-muted">
            @if (justSaved()) {
              <ng-container i18n>Saved.</ng-container>
            }
          </span>
          @if (lines().length === 0 && !justSaved()) {
            <span class="mr-auto text-sm text-muted" i18n>
              No line of business chosen: the analysis then assigns without one.
            </span>
          }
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
    </section>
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

  protected readonly codes = CODES;
  protected readonly key = key;
  protected readonly chipOutline = FOCUS_OUTLINE;
  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  protected readonly saved = linkedSignal(() => this.initial());
  protected readonly lines = linkedSignal<Line[]>(() => this.saved().lines);
  protected readonly main = linkedSignal<string | null>(() => {
    const saved = this.saved();
    return saved.main === null || saved.main === undefined ? null : key(saved.lines[saved.main]);
  });
  // The one named, while it is chosen; else the first, as the server takes it.
  protected readonly mainKey = computed(() => {
    const keys = this.lines().map(key);
    const main = this.main();
    return main !== null && keys.includes(main) ? main : (keys[0] ?? null);
  });
  protected readonly ownLines = computed(() => this.lines().filter((line) => !line.code));
  protected readonly ownDraft = signal('');
  protected readonly ownError = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly justSaved = signal(false);
  protected readonly failure = signal<string | null>(null);

  private readonly unchanged = computed(() => {
    const saved = this.saved();
    const savedMain =
      saved.main === null || saved.main === undefined ? null : key(saved.lines[saved.main]);
    return (
      this.lines().map(key).join('|') === saved.lines.map(key).join('|') &&
      this.mainKey() === savedMain
    );
  });
  protected readonly canSave = computed(() => !this.unchanged() && !this.saving());

  protected chosen(code: Code): boolean {
    return this.lines().some((line) => line.code === code);
  }

  protected toggle(code: Code): void {
    this.lines.update((lines) =>
      this.chosen(code) ? lines.filter((line) => line.code !== code) : [...lines, { code }],
    );
    this.justSaved.set(false);
  }

  protected remove(line: Line): void {
    this.lines.update((lines) => lines.filter((each) => key(each) !== key(line)));
    this.justSaved.set(false);
  }

  /** Several ways of writing one line of business are one; words that name a listed one choose it. */
  protected addOwn(): void {
    const own = this.ownDraft().trim().replace(/\s+/g, ' ');
    if (!own) {
      this.ownError.set($localize`Please describe the line of business.`);
      focusOnceDrawn(this.host, '[data-field="own"]', this.injector);
      return;
    }
    const listed = CODES.find((code) => label(code).toLowerCase() === own.toLowerCase());
    const line: Line = listed ? { code: listed } : { own };
    if (this.lines().some((each) => key(each) === key(line))) {
      this.ownError.set($localize`This line of business is chosen already.`);
      focusOnceDrawn(this.host, '[data-field="own"]', this.injector);
      return;
    }
    this.lines.update((lines) => [...lines, line]);
    this.ownDraft.set('');
    this.justSaved.set(false);
  }

  protected label(code: Code): string {
    return label(code);
  }

  protected name(line: Line): string {
    return line.code ? label(line.code) : (line.own ?? '');
  }

  protected removeLabel(own: string): string {
    return $localize`Remove: ${own}:line:`;
  }

  protected async save(): Promise<void> {
    if (!this.canSave()) {
      return;
    }
    const lines = this.lines();
    const main = this.mainKey();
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
      this.saved.set(saved);
      this.justSaved.set(true);
    } catch (error) {
      const { message, refused } = await saveFailure(error, this.organizations, {
        [HttpStatusCode.BadRequest]: $localize`These lines of business were not accepted: each at most once, in up to 80 characters.`,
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

/** A listed line of business in the user's language. */
export function label(code: Code): string {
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
