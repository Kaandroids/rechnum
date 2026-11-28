import {
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChildren,
  ElementRef,
  inject,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { UiButton } from './button';
import { FIELD_LOOK } from './field';
import { FOCUS_OUTLINE } from './focus';
import { UiIcon } from './icon';
import { UiPopover } from './popover';

let nextId = 0;

/**
 * One bar for narrowing a list (design canvas "Eingang · Suche V2", #317): its views as a
 * `ui-segmented`, a `ui-search-field` where there is something to search, and a `ui-filter-menu`;
 * the active filters as `ui-filter-chip`s below it, each taking its filter off.
 *
 * ```html
 * <ui-filter-bar label="Documents">
 *   <ui-segmented label="View" [hideLabel]="true">…</ui-segmented>
 *   <ui-search-field label="Search file names" [(value)]="query" />
 *   <ui-filter-menu>…</ui-filter-menu>
 *   <ui-filter-chip chips label="Anna Neumann" (remove)="…" />
 * </ui-filter-bar>
 * ```
 */
@Component({
  selector: 'ui-filter-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2.5' },
  template: `
    <div
      role="search"
      [attr.aria-label]="label()"
      class="flex flex-wrap items-center gap-2 rounded-lg border border-subtle bg-ground p-1.5"
    >
      <ng-content />
    </div>
    <!-- Without active filters, nothing: no empty row. -->
    <div class="flex flex-wrap gap-2 empty:hidden"><ng-content select="[chips]" /></div>
  `,
})
export class UiFilterBar {
  /** Names the bar for screen readers, such as "Search documents". */
  readonly label = input.required<string>();
  /** The active filters: what the Filter button counts, one source with what is shown. */
  readonly chips = contentChildren(UiFilterChip);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /**
   * Where focus goes once a chip takes itself off: the next chip, else the one before, else the
   * Filter button, so it never falls to the page.
   */
  focusAfterRemoving(chip: HTMLElement): void {
    const bar = this.host.nativeElement;
    const buttons = Array.from(bar.querySelectorAll<HTMLElement>('ui-filter-chip button'));
    const index = buttons.findIndex((button) => chip.contains(button));
    const next =
      buttons[index + 1] ??
      buttons[index - 1] ??
      bar.querySelector<HTMLElement>('ui-filter-menu button');
    next?.focus();
  }
}

/** A field to type a search in, inside a `ui-filter-bar`. */
@Component({
  selector: 'ui-search-field',
  imports: [UiIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative flex min-w-0 grow basis-56' },
  template: `
    <ui-icon
      name="search"
      [size]="16"
      class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
    />
    <input
      #field
      type="search"
      [class]="inputClasses"
      [attr.aria-label]="label()"
      [placeholder]="placeholder()"
      [attr.maxlength]="maxLength()"
      [value]="value()"
      (input)="value.set($any($event.target).value)"
    />
  `,
})
export class UiSearchField {
  /** The field's name for screen readers, such as "Search file names". */
  readonly label = input.required<string>();
  readonly placeholder = input('');
  /** As long as the server takes a term, so a longer one cannot be typed rather than fail. */
  readonly maxLength = input<number | null>(null);
  readonly value = model('');
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');
  // As every field looks, as tall as a small button, with room for the icon.
  protected readonly inputClasses = `h-10 w-full min-w-0 pr-3 pl-9 text-sm placeholder:text-muted ${FIELD_LOOK}`;

  focus(): void {
    this.field().nativeElement.focus();
  }
}

/**
 * The "Filter" button of a `ui-filter-bar`, with the number of active filters, opening a panel with
 * the filters (`ui-choice-group`s).
 */
@Component({
  selector: 'ui-filter-menu',
  imports: [UiButton, UiIcon, UiPopover],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex' },
  template: `
    <button
      #button
      uiButton="secondary"
      size="small"
      type="button"
      aria-haspopup="dialog"
      [attr.aria-expanded]="panel.opened()"
      (click)="panel.toggle(button)"
    >
      <ui-icon name="filter" [size]="16" />
      <ng-container i18n>Filter</ng-container>
      @if (active() > 0) {
        <span aria-hidden="true" class="rounded-full bg-ink px-1.5 font-mono text-xs text-white">{{
          active()
        }}</span>
        <span class="sr-only" i18n>, {{ active() }} active</span>
      }
    </button>
    <!-- Shrinks to a narrow or zoomed screen, and scrolls when the choices are taller. -->
    <ui-popover
      #panel="uiPopover"
      [label]="label()"
      edge="end"
      class="max-h-[calc(100dvh-2rem)] w-75 max-w-[calc(100vw-2rem)] gap-4 overflow-y-auto p-4"
    >
      <ng-content />
    </ui-popover>
  `,
})
export class UiFilterMenu {
  private readonly bar = inject(UiFilterBar, { optional: true });
  /** How many filters are on, shown on the button: the bar's chips. */
  protected readonly active = computed(() => this.bar?.chips().length ?? 0);
  /** The panel's name for screen readers. */
  readonly label = input($localize`Filter`);
}

export interface Choice {
  value: string;
  label: string;
  /** Shown but not to be picked, such as what comes later; `hint` says why. */
  disabled?: boolean;
  hint?: string;
}

/** A filter of a `ui-filter-menu`: one of a few choices, such as who uploaded or a period. */
@Component({
  selector: 'ui-choice-group',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset class="flex flex-col gap-1">
      <legend class="mb-1.5 text-sm font-bold">{{ label() }}</legend>
      @for (choice of choices(); track choice.value) {
        <label
          class="flex items-center gap-2.5 rounded-sm py-1.5 text-sm"
          [class.cursor-pointer]="!choice.disabled"
          [class.text-muted]="choice.disabled"
        >
          <input
            type="radio"
            class="size-4.5 shrink-0 accent-ink"
            [name]="name"
            [value]="choice.value"
            [checked]="choice.value === value()"
            [disabled]="!!choice.disabled"
            [attr.data-autofocus]="choice.value === value() ? '' : null"
            (change)="value.set(choice.value)"
          />
          <span class="wrap-anywhere">{{ choice.label }}</span>
          @if (choice.hint) {
            <span class="ml-auto shrink-0 text-xs font-bold">{{ choice.hint }}</span>
          }
        </label>
      }
    </fieldset>
  `,
})
export class UiChoiceGroup {
  readonly label = input.required<string>();
  readonly choices = input.required<Choice[]>();
  readonly value = model.required<string>();
  protected readonly name = `ui-choice-group-${nextId++}`;
}

/**
 * An active filter under a `ui-filter-bar`, as a button that takes it off. Give it the attribute
 * `chips` so the bar places it below.
 */
@Component({
  selector: 'ui-filter-chip',
  imports: [UiIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex' },
  template: `
    <button type="button" [attr.aria-label]="removeLabel()" [class]="classes" (click)="take()">
      <span class="wrap-anywhere">{{ label() }}</span>
      <ui-icon name="close" [size]="14" />
    </button>
  `,
})
export class UiFilterChip {
  /** The filter, such as "Anna Neumann". */
  readonly label = input.required<string>();
  readonly remove = output();
  private readonly bar = inject(UiFilterBar, { optional: true });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly removeLabel = computed(
    () => $localize`Remove filter: ${this.label()}:filter:`,
  );
  protected readonly classes =
    'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-info-line bg-info-surface pr-1.5 pl-3 text-sm font-bold text-info-ink hover:border-info-mark ' +
    FOCUS_OUTLINE;

  protected take(): void {
    // Before the page removes this chip with its focused button.
    this.bar?.focusAfterRemoving(this.host.nativeElement);
    this.remove.emit();
  }
}
