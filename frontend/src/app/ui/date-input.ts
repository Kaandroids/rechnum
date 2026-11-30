import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { createGlobalPositionStrategy } from '@angular/cdk/overlay';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChild,
  DestroyRef,
  effect,
  afterNextRender,
  ElementRef,
  inject,
  Injector,
  input,
  LOCALE_ID,
  signal,
  TemplateRef,
  viewChild,
} from '@angular/core';
import { focusOnceDrawn } from './focus';
import { UiFormField } from './form-field';
import { UiIcon } from './icon';
import { UiInput } from './input';
import { UiPopover } from './popover';
import { UiSelect } from './select';

/**
 * A German day as it is typed: digits only, the dots set after the day and the month, so 16112026
 * reads 16.11.2026 (design canvas "Datumsauswahl", version "v2 Vereinbart", #419). Other characters
 * are dropped; at most eight digits.
 */
export function maskedDay(text: string): string {
  const digits = text.replace(/\D/g, '').slice(0, 8);
  return digits.length < 2
    ? digits
    : digits.length < 4
      ? `${digits.slice(0, 2)}.${digits.slice(2)}`
      : `${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4)}`;
}

/**
 * The day a typed text names: null for none typed, `incomplete` for too few digits, `none` for a day
 * that does not exist (31.02.2026). Six digits name a day of this century (16.11.26), as the
 * analysis reads a printed year of two digits.
 */
export function parsedDay(text: string): Date | 'incomplete' | 'none' | null {
  const digits = text.replace(/\D/g, '');
  if (!digits) {
    return null;
  }
  if (digits.length !== 6 && digits.length !== 8) {
    return 'incomplete';
  }
  const day = Number(digits.slice(0, 2));
  const month = Number(digits.slice(2, 4));
  const year = Number(digits.slice(4)) + (digits.length === 6 ? 2000 : 0);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? date
    : 'none';
}

/** Whether a text is in the form the field keeps a day in, digits and the dots it sets. */
function shaped(text: string): boolean {
  return text === maskedDay(text);
}

/** A whole day given at once, as pasted: 16.11.2026, 1.2.2026 or 16112026; null for another form. */
function wholeDay(text: string): string | null {
  const dotted = text.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/);
  if (dotted) {
    return maskedDay(dotted[1].padStart(2, '0') + dotted[2].padStart(2, '0') + dotted[3]);
  }
  return /^\d{1,8}$/.test(text.trim()) ? maskedDay(text.trim()) : null;
}

/** The place in a masked day after its given number of digits, past a dot that follows them. */
function caretAfter(masked: string, digits: number): number {
  let seen = 0;
  for (let index = 0; index < masked.length; index++) {
    if (seen === digits) {
      return masked[index] === '.' ? index + 1 : index;
    }
    if (/\d/.test(masked[index])) {
      seen++;
    }
  }
  return masked.length;
}

/** 16.11.2026: how the day is printed and kept. */
export function printedDay(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(date.getDate())}.${two(date.getMonth() + 1)}.${date.getFullYear()}`;
}

/**
 * A day as the API gives one: a day (2026-11-15) as that day wherever the browser is, a moment
 * (2026-11-15T09:12:00Z) as the day it was where the browser is, as the app shows every moment.
 */
function apiDay(text: string | null): Date | null {
  if (!text) {
    return null;
  }
  const day = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (day) {
    return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  }
  const moment = new Date(text);
  return Number.isNaN(moment.getTime())
    ? null
    : new Date(moment.getFullYear(), moment.getMonth(), moment.getDate());
}

const sameDay = (a: Date | null, b: Date | null) =>
  !!a &&
  !!b &&
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/** At most the days this month has: the 31st a month on is the 30th or the 28th. */
function monthsOn(day: Date, months: number): Date {
  const first = new Date(day.getFullYear(), day.getMonth() + months, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return new Date(first.getFullYear(), first.getMonth(), Math.min(day.getDate(), last));
}

/**
 * Wraps a date `uiInput`: digits are typed and the dots set ({@link maskedDay}), and a calendar
 * opens from the button at its end, or with Alt+↓ in the field. The input stays a native element in
 * its `ui-form-field`, whose label, hint and error it keeps; a day that is not whole or does not
 * exist is said there once focus leaves the field. A picked day is written into the input as if
 * typed, so the form reads it the same way.
 *
 * The calendar is a grid of days, Monday first (WCAG 2.2 AA): arrows move a day or a week, Page
 * Up/Down a month, with Shift a year, Home and End to the week's ends; Enter picks, Esc closes, and
 * focus goes back to the field.
 *
 * ```html
 * <ui-form-field label="Rechnungsdatum">
 *   <ui-date-input label="Rechnungsdatum" [marked]="arrivedAt" markedLabel="Eingang des Belegs">
 *     <input uiInput [value]="text" (input)="type($any($event.target).value)" />
 *   </ui-date-input>
 * </ui-form-field>
 * ```
 */
@Component({
  selector: 'ui-date-input',
  imports: [NgTemplateOutlet, UiIcon, UiPopover, UiSelect],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The calendar's month and year lists are not the field's control: they take neither its id nor
  // its error. The projected input still finds the field.
  viewProviders: [{ provide: UiFormField, useValue: null }],
  host: {
    class: 'relative block',
    '(focusout)': 'check($event)',
    '(keydown)': 'openFromField($event)',
  },
  template: `
    <ng-content />
    <span class="sr-only" aria-live="polite">{{ announced() }}</span>
    <button
      #button
      type="button"
      class="absolute inset-y-0 right-0 flex w-12 cursor-pointer items-center justify-center rounded-r-md text-muted hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed"
      [disabled]="disabled()"
      [attr.aria-label]="openLabel()"
      aria-haspopup="dialog"
      [attr.aria-expanded]="panel.opened()"
      (click)="toggle()"
    >
      <ui-icon name="calendar" [size]="18" />
    </button>
    <ui-popover
      #panel="uiPopover"
      [label]="pickLabel()"
      edge="end"
      (keydown.escape)="escape($event)"
    >
      <!-- Drawn only while open: a form has several dates, each with six weeks of days. -->
      @if (panel.opened()) {
        <ng-container [ngTemplateOutlet]="calendar" />
      }
    </ui-popover>
    <!-- On a phone, a sheet from the bottom with days large enough to tap (design canvas
         "Datumsauswahl"): a panel next to a field near the screen's end would not fit. -->
    <ng-template #sheetTemplate>
      <div
        class="flex max-h-[calc(100dvh-1rem)] flex-col gap-2 overflow-y-auto rounded-t-lg bg-surface px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-card"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="font-display text-lg font-extrabold">{{ label() }}</span>
          <button
            type="button"
            class="cursor-pointer rounded-sm px-1.5 py-1 text-sm font-bold text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
            (click)="closeSheet()"
          >
            {{ closeLabel }}
          </button>
        </div>
        <ng-container [ngTemplateOutlet]="calendar" />
      </div>
    </ng-template>
    <ng-template #calendar>
      <div
        data-calendar
        class="flex flex-col gap-2"
        [class.w-80]="!sheet()"
        [class.max-w-[calc(100vw-2rem)]]="!sheet()"
        [class.max-h-[calc(100dvh-2rem)]]="!sheet()"
        [class.overflow-y-auto]="!sheet()"
        [class.p-3]="!sheet()"
        [class.mx-auto]="sheet()"
        [class.w-full]="sheet()"
        [class.max-w-md]="sheet()"
      >
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md border border-line hover:bg-subtle focus-visible:outline-2 focus-visible:outline-accent"
            [attr.aria-label]="previousLabel"
            (click)="focusDay.set(monthsOn(focusDay(), -1))"
          >
            <ui-icon name="previous" [size]="16" />
          </button>
          <select
            uiSelect="small"
            class="min-w-0 flex-1"
            [attr.aria-label]="monthLabel"
            (change)="showMonth($any($event.target).value)"
          >
            @for (name of months(); track $index) {
              <option [value]="$index" [selected]="$index === focusDay().getMonth()">
                {{ name }}
              </option>
            }
          </select>
          <select
            uiSelect="small"
            [attr.aria-label]="yearLabel"
            (change)="showYear($any($event.target).value)"
          >
            @for (year of years(); track year) {
              <option [value]="year" [selected]="year === focusDay().getFullYear()">
                {{ year }}
              </option>
            }
          </select>
          <button
            type="button"
            class="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md border border-line hover:bg-subtle focus-visible:outline-2 focus-visible:outline-accent"
            [attr.aria-label]="nextLabel"
            (click)="focusDay.set(monthsOn(focusDay(), 1))"
          >
            <ui-icon name="next" [size]="16" />
          </button>
        </div>
        <table
          role="grid"
          class="w-full table-fixed border-collapse"
          [attr.aria-label]="viewLabel()"
        >
          <thead>
            <tr>
              @for (weekday of weekdays(); track $index) {
                <th
                  scope="col"
                  class="pt-1 pb-1.5 text-xs font-bold text-muted"
                  [attr.abbr]="weekday.long"
                >
                  {{ weekday.short }}
                </th>
              }
            </tr>
          </thead>
          <tbody>
            @for (week of weeks(); track $index) {
              <tr>
                @for (day of week; track day.time) {
                  <td class="p-px text-center">
                    <button
                      type="button"
                      data-day
                      class="relative aspect-square w-full cursor-pointer rounded-sm text-sm font-semibold tabular-nums hover:bg-subtle focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-accent"
                      [class.text-muted]="!day.inMonth"
                      [class.font-normal]="!day.inMonth"
                      [class.ring-1]="day.today && !day.chosen && !day.isStart"
                      [class.ring-line-strong]="day.today && !day.chosen && !day.isStart"
                      [class.ring-2]="day.isStart"
                      [class.ring-ink]="day.isStart"
                      [class.ring-inset]="day.today || day.isStart"
                      [class.bg-info-surface]="day.inRange || day.isStart"
                      [class.rounded-none]="day.inRange"
                      [class.bg-ink]="day.chosen"
                      [class.text-white]="day.chosen"
                      [class.hover:bg-ink]="day.chosen"
                      [class.after:absolute]="day.marked"
                      [class.after:bottom-1]="day.marked"
                      [class.after:left-1/2]="day.marked"
                      [class.after:size-1.5]="day.marked"
                      [class.after:-translate-x-1/2]="day.marked"
                      [class.after:rounded-full]="day.marked"
                      [class.after:bg-attention-mark]="day.marked"
                      [attr.tabindex]="day.focused ? 0 : -1"
                      [attr.data-autofocus]="day.focused ? '' : null"
                      [attr.aria-label]="day.label"
                      [attr.aria-pressed]="day.chosen"
                      (click)="pick(day.date)"
                      (keydown)="move($event, day.date)"
                    >
                      {{ day.date.getDate() }}
                    </button>
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-subtle pt-2">
          @if (markedDay() && markedLabel()) {
            <span class="flex items-center gap-1.5 text-xs text-muted">
              <span aria-hidden="true" class="size-1.5 rounded-full bg-attention-mark"></span>
              {{ markedLabel() }}
            </span>
          }
          <span class="ml-auto flex gap-1">
            <button
              type="button"
              class="cursor-pointer rounded-sm px-1.5 py-1 text-sm font-bold text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
              (click)="pick(today())"
              i18n="pick today's date"
            >
              Today
            </button>
            @if (text()) {
              <button
                type="button"
                class="cursor-pointer rounded-sm px-1.5 py-1 text-sm font-bold text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                (click)="clear()"
                i18n="empty a date field"
              >
                Clear
              </button>
            }
          </span>
        </div>
      </div>
    </ng-template>
  `,
})
export class UiDateInput {
  /** The field's name, for the calendar's button and its dialog. */
  readonly label = input.required<string>();
  /** A day the calendar marks, as the API gives a day or a moment, such as when the document arrived. */
  readonly marked = input<string | null>(null);
  /** What the marked day is, beside its mark and in its name. */
  readonly markedLabel = input('');
  /** The start of a period this day ends, as typed: the days between are shaded. */
  readonly from = input<string | null>(null);

  // Past its own view providers, which keep the field from the calendar's lists.
  private readonly field = inject(UiFormField, { optional: true, skipSelf: true });
  private readonly injector = inject(Injector);
  private readonly locale = inject(LOCALE_ID);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly inputRef = contentChild.required(UiInput, { read: ElementRef });
  private readonly panel = viewChild.required<UiPopover>('panel');
  private readonly button = viewChild.required<ElementRef<HTMLButtonElement>>('button');
  private readonly sheetTemplate = viewChild.required<TemplateRef<unknown>>('sheetTemplate');
  private readonly dialog = inject(Dialog);
  private sheetRef: DialogRef | null = null;

  /** The day today, read when the calendar opens: a page left open overnight moves on with it. */
  protected readonly today = signal(new Date());
  /** Whether a person typed in the field since focus last left it. */
  private typed = false;
  /** The text in the field, kept in step with what is typed or picked. */
  protected readonly text = signal('');
  protected readonly disabled = signal(false);
  /** The calendar as a sheet from the bottom, on a phone. */
  protected readonly sheet = signal(false);
  /** A problem with what was typed, read out when focus leaves the field. */
  protected readonly announced = signal('');
  /** The day the keyboard is on, and the month shown. */
  protected readonly focusDay = signal(new Date());
  protected readonly monthsOn = monthsOn;

  protected readonly markedDay = computed(() => apiDay(this.marked()));
  private readonly chosen = computed(() => {
    const day = parsedDay(this.text());
    return day instanceof Date ? day : null;
  });
  private readonly start = computed(() => {
    const day = parsedDay(this.from() ?? '');
    return day instanceof Date ? day : null;
  });

  protected readonly openLabel = computed(
    () => $localize`Open the calendar: ${this.label()}:field:`,
  );
  protected readonly pickLabel = computed(() => $localize`Choose a day: ${this.label()}:field:`);
  protected readonly previousLabel = $localize`Previous month`;
  protected readonly nextLabel = $localize`Next month`;
  protected readonly monthLabel = $localize`Month`;
  protected readonly yearLabel = $localize`Year`;
  protected readonly closeLabel = $localize`Close`;

  protected readonly months = computed(() => {
    const format = new Intl.DateTimeFormat(this.locale, { month: 'long' });
    return Array.from({ length: 12 }, (_, month) => format.format(new Date(2026, month, 1)));
  });
  /** Monday first, as German calendars start the week. */
  protected readonly weekdays = computed(() => {
    const short = new Intl.DateTimeFormat(this.locale, { weekday: 'short' });
    const long = new Intl.DateTimeFormat(this.locale, { weekday: 'long' });
    // 2026-11-30 is a Monday.
    return Array.from({ length: 7 }, (_, index) => {
      const day = new Date(2026, 10, 30 + index);
      return { short: short.format(day).replace(/\.$/, ''), long: long.format(day) };
    });
  });
  protected readonly years = computed(() => {
    const now = this.today().getFullYear();
    const shown = this.focusDay().getFullYear();
    const first = Math.min(now - 10, shown);
    const last = Math.max(now + 5, shown);
    return Array.from({ length: last - first + 1 }, (_, index) => first + index);
  });
  protected readonly viewLabel = computed(
    () => `${this.months()[this.focusDay().getMonth()]} ${this.focusDay().getFullYear()}`,
  );
  protected readonly weeks = computed(() => {
    const view = this.focusDay();
    const first = new Date(view.getFullYear(), view.getMonth(), 1);
    const lead = (first.getDay() + 6) % 7;
    const name = new Intl.DateTimeFormat(this.locale, { dateStyle: 'full' });
    const todayWord = $localize`today`;
    const startWord = $localize`start of the period`;
    const rangeWord = $localize`in the period`;
    return Array.from({ length: 6 }, (_, week) =>
      Array.from({ length: 7 }, (_, weekday) => {
        const date = new Date(view.getFullYear(), view.getMonth(), 1 - lead + week * 7 + weekday);
        const today = sameDay(date, this.today());
        const marked = sameDay(date, this.markedDay());
        const chosen = sameDay(date, this.chosen());
        const start = this.start();
        const end = this.chosen();
        const isStart = sameDay(date, start);
        const inRange = !!start && !!end && date > start && date < end;
        return {
          date,
          time: date.getTime(),
          inMonth: date.getMonth() === view.getMonth(),
          today,
          marked,
          chosen,
          isStart,
          inRange,
          focused: sameDay(date, this.focusDay()),
          label: [
            name.format(date),
            today ? todayWord : null,
            marked ? this.markedLabel() : null,
            isStart ? startWord : inRange ? rangeWord : null,
          ]
            .filter((part) => part)
            .join(', '),
        };
      }),
    );
  });

  constructor() {
    // In the capture phase, before the form's own listener on the input, so it reads the text with
    // its dots; the template's listeners only bubble.
    const host = this.host.nativeElement;
    const mask = (event: Event) => this.mask(event);
    host.addEventListener('input', mask, { capture: true });
    inject(DestroyRef).onDestroy(() => {
      host.removeEventListener('input', mask, { capture: true });
      // Never outlives its field.
      this.sheetRef?.close();
    });
    effect(() => {
      const field: HTMLInputElement = this.inputRef().nativeElement;
      // Room for the button, so the text does not run under it; digits on a phone's keyboard.
      field.classList.add('pr-12');
      field.inputMode = 'numeric';
      field.autocomplete = 'off';
      field.placeholder ||= $localize`DD.MM.YYYY`;
      this.text.set(field.value);
      this.disabled.set(field.disabled);
    });
    // The form may disable the input while it saves: the button follows it.
    const watch = new MutationObserver(() =>
      this.disabled.set(this.inputRef().nativeElement.disabled),
    );
    afterNextRender(() =>
      watch.observe(this.inputRef().nativeElement, {
        attributes: true,
        attributeFilter: ['disabled'],
      }),
    );
    inject(DestroyRef).onDestroy(() => watch.disconnect());
  }

  private mask(event: Event): void {
    const field = event.target as HTMLInputElement;
    if (field !== this.inputRef().nativeElement) {
      return;
    }
    const before = this.text();
    const kind = (event as InputEvent).inputType ?? '';
    // Pasted or filled in whole: a day as 16.11.2026 or 1.2.2026 is taken; another form, such as
    // 2026-11-16, is left as given, as are digits typed into a day printed otherwise (16. November
    // 2026), which the analysis reads as printed.
    if (kind.startsWith('insertFrom') || kind === 'insertReplacementText' || !shaped(before)) {
      const whole = wholeDay(field.value);
      if (whole !== null) {
        field.value = whole;
      }
      this.text.set(field.value);
      this.typed = true;
      return;
    }
    // Where the caret stands, counted in digits: a digit changed amid the day keeps its place.
    let caret = field.value
      .slice(0, field.selectionStart ?? field.value.length)
      .replace(/\D/g, '').length;
    let digits = field.value.replace(/\D/g, '');
    // A dot deleted takes the digit before it, so deleting goes on as typing went.
    if (
      (event as InputEvent).inputType === 'deleteContentBackward' &&
      digits === before.replace(/\D/g, '') &&
      caret > 0
    ) {
      digits = digits.slice(0, caret - 1) + digits.slice(caret);
      caret -= 1;
    }
    const masked = maskedDay(digits);
    if (field.value !== masked) {
      field.value = masked;
      const at = caretAfter(masked, Math.min(caret, 8));
      field.setSelectionRange(at, at);
    }
    this.text.set(masked);
    this.typed = true;
    // A problem said is taken back once the day is whole and real; a new one waits for focus to leave.
    if (this.field && !this.problem(masked)) {
      this.field.controlError.set(null);
    }
  }

  /** Once focus leaves the field: six digits become the day with its year, a problem is said. */
  protected check(event: FocusEvent): void {
    const field = this.inputRef().nativeElement;
    const next = event.relatedTarget as Element | null;
    // Into the field's own calendar, the day is still being chosen; a day read and not typed in is
    // the analysis's to judge, as printed.
    if (
      event.target !== field ||
      !this.typed ||
      !shaped(field.value) ||
      (next && (next === this.button().nativeElement || next.closest('[data-calendar]')))
    ) {
      return;
    }
    this.typed = false;
    const day = parsedDay(field.value);
    if (day instanceof Date && printedDay(day) !== field.value) {
      this.write(printedDay(day));
    }
    const problem = this.problem(field.value);
    this.field?.controlError.set(problem);
    // Said aloud as it comes: focus has moved on, so the field's description is not read now.
    this.announced.set(problem ?? '');
  }

  protected openFromField(event: KeyboardEvent): void {
    if (
      event.target === this.inputRef().nativeElement &&
      event.altKey &&
      event.key === 'ArrowDown'
    ) {
      event.preventDefault();
      this.open();
    }
  }

  protected toggle(): void {
    if (this.panel().opened() || this.sheet()) {
      this.shut();
    } else {
      this.open();
    }
  }

  protected showMonth(month: string): void {
    const day = this.focusDay();
    this.focusDay.set(monthsOn(day, Number(month) - day.getMonth()));
  }

  protected showYear(year: string): void {
    const day = this.focusDay();
    this.focusDay.set(monthsOn(day, (Number(year) - day.getFullYear()) * 12));
  }

  protected pick(day: Date): void {
    this.write(printedDay(day));
    this.field?.controlError.set(null);
    this.shut();
    this.inputRef().nativeElement.focus();
  }

  protected clear(): void {
    this.write('');
    this.field?.controlError.set(null);
    this.shut();
    this.inputRef().nativeElement.focus();
  }

  /** Arrows, Page Up and Down, Home and End move the day in focus, the month following it. */
  protected move(event: KeyboardEvent, from: Date): void {
    const weekday = (from.getDay() + 6) % 7;
    const days: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
      Home: -weekday,
      End: 6 - weekday,
    };
    let to: Date | null = null;
    if (event.key in days) {
      to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days[event.key]);
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      to = monthsOn(from, (event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1));
    }
    if (to) {
      event.preventDefault();
      this.focusDay.set(to);
      focusOnceDrawn(
        this.host.nativeElement.ownerDocument,
        '[data-calendar] [data-day][tabindex="0"]',
        this.injector,
      );
    }
  }

  /**
   * Esc closes it without a change, focus back in the field; only it, not a dialog or window it
   * stands in, as the panel stays next to the field in the page.
   */
  protected escape(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.closeSheet();
  }

  /** Closes the calendar, focus back in the field. */
  protected closeSheet(): void {
    this.shut();
    this.inputRef().nativeElement.focus();
  }

  private open(): void {
    if (this.inputRef().nativeElement.disabled) {
      return;
    }
    // The form may have set the text since, through the input's value.
    this.text.set(this.inputRef().nativeElement.value);
    this.today.set(new Date());
    this.focusDay.set(this.chosen() ?? this.start() ?? this.today());
    const page = this.host.nativeElement.ownerDocument;
    if (page.defaultView?.matchMedia?.('(width < 48rem)').matches) {
      this.sheet.set(true);
      // A dialog of its own: above everything, focus kept in it, closed by Esc and by the shade,
      // focus then back in the field.
      const ref = this.dialog.open(this.sheetTemplate(), {
        ariaModal: true,
        ariaLabel: this.pickLabel(),
        autoFocus: '[data-calendar] [data-day][tabindex="0"]',
        restoreFocus: this.inputRef().nativeElement,
        backdropClass: 'bg-ink/45',
        panelClass: 'w-full',
        positionStrategy: createGlobalPositionStrategy(this.injector).bottom('0').left('0'),
        width: '100%',
        maxWidth: 'none',
      });
      this.sheetRef = ref;
      ref.closed.subscribe(() => {
        if (this.sheetRef === ref) {
          this.sheetRef = null;
          this.sheet.set(false);
        }
      });
    } else {
      // Under the field, its right edge with the field's; the popover focuses the day in focus.
      this.panel().open(this.button().nativeElement);
    }
  }

  private shut(): void {
    this.panel().close(false);
    this.sheetRef?.close();
  }

  /** As if typed: the form's own listener on the input reads it. */
  private write(text: string): void {
    const field = this.inputRef().nativeElement;
    field.value = text;
    this.text.set(text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  private problem(text: string): string | null {
    const day = parsedDay(text);
    return day === 'incomplete'
      ? $localize`Please enter the whole day, such as 16.11.2026.`
      : day === 'none'
        ? $localize`This day does not exist. Please check the day and the month.`
        : null;
  }
}
