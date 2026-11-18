import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import { UiButton } from './button';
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
 *   <ui-filter-menu [active]="2">…</ui-filter-menu>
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
}

/** A field to type a search in, inside a `ui-filter-bar`. */
@Component({
  selector: 'ui-search-field',
  imports: [UiIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-[1_1_14rem]' },
  template: `
    <label
      class="flex h-9 min-w-0 flex-1 cursor-text items-center gap-2 rounded-md border border-line bg-surface px-2.5 focus-within:border-accent focus-within:outline-1 focus-within:outline-accent"
    >
      <ui-icon name="search" [size]="16" class="text-muted" />
      <input
        type="search"
        class="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted"
        [attr.aria-label]="label()"
        [placeholder]="placeholder()"
        [value]="value()"
        (input)="value.set($any($event.target).value)"
      />
    </label>
  `,
})
export class UiSearchField {
  /** The field's name for screen readers, such as "Search file names". */
  readonly label = input.required<string>();
  readonly placeholder = input('');
  readonly value = model('');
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
    <ui-popover #panel="uiPopover" [label]="label()" edge="end" class="w-75 gap-4 p-4">
      <ng-content />
    </ui-popover>
  `,
})
export class UiFilterMenu {
  /** How many filters are on, shown on the button. */
  readonly active = input(0);
  /** The panel's name for screen readers. */
  readonly label = input($localize`Filter`);
}

export interface Choice {
  value: string;
  label: string;
}

/** A filter of a `ui-filter-menu`: one of a few choices, such as who uploaded or a period. */
@Component({
  selector: 'ui-choice-group',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset class="flex flex-col gap-1">
      <legend class="mb-1.5 text-sm font-bold">{{ label() }}</legend>
      @for (choice of choices(); track choice.value) {
        <label class="flex cursor-pointer items-center gap-2.5 rounded-sm py-1.5 text-sm">
          <input
            type="radio"
            class="size-4.5 shrink-0 accent-ink"
            [name]="name"
            [value]="choice.value"
            [checked]="choice.value === value()"
            (change)="value.set(choice.value)"
          />
          <span class="wrap-anywhere">{{ choice.label }}</span>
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
    <button
      type="button"
      [attr.aria-label]="removeLabel()"
      [class]="classes"
      (click)="remove.emit()"
    >
      <span class="wrap-anywhere">{{ label() }}</span>
      <ui-icon name="close" [size]="14" />
    </button>
  `,
})
export class UiFilterChip {
  /** The filter, such as "Anna Neumann". */
  readonly label = input.required<string>();
  readonly remove = output();
  protected readonly removeLabel = computed(
    () => $localize`Remove filter: ${this.label()}:filter:`,
  );
  protected readonly classes =
    'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-info-line bg-info-surface pr-1.5 pl-3 text-sm font-bold text-info-ink hover:border-info-mark ' +
    FOCUS_OUTLINE;
}
