import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  LOCALE_ID,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { UserOrganization } from '../api';
import { Organizations } from '../organization/organizations';
import { roleLabel } from '../organization/roles';
import { UiIcon, UiInput, UiPopover } from '../ui';
import { FOCUS_OUTLINE, FOCUS_OUTLINE_INSET } from '../ui/focus';
import { opensInPlace } from './sidebar';

/** Most people switch between two or three organizations; the rest stays findable A–Z. */
const RECENT_SHOWN = 3;

interface Section {
  id: string;
  label: string;
  organizations: UserOrganization[];
}

let nextId = 0;

/**
 * The organization this tab works in, as a card with the user's role there, opening a panel to
 * switch: a search field over the user's organizations, the recently opened ones first. The search
 * field keeps focus while the arrow keys move through the list (the WAI-ARIA combobox pattern).
 * The shell does the switch, so it can close the drawer and report a failure where the page shows
 * it.
 */
@Component({
  selector: 'app-organization-switcher',
  imports: [RouterLink, UiIcon, UiInput, UiPopover],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0' },
  template: `
    @if (current(); as current) {
      <button
        #card
        type="button"
        [class]="cardClasses"
        aria-haspopup="dialog"
        [attr.aria-expanded]="panel.opened()"
        (click)="panel.toggle(card)"
      >
        <span [class]="chipClasses" class="size-9" aria-hidden="true">{{
          initials(current.name)
        }}</span>
        <span class="flex min-w-0 flex-col items-start leading-tight">
          <span class="max-w-full truncate font-extrabold"
            ><span class="sr-only" i18n>Organization:</span> {{ current.name }}</span
          >
          <span class="text-xs font-semibold text-muted">{{ role(current.role) }}</span>
        </span>
        <ui-icon class="text-muted" [size]="14" path="M5 6l3-3 3 3M5 10l3 3 3-3" />
      </button>
      <!-- Never taller than the screen: the list shrinks and scrolls; search and link stay. -->
      <ui-popover
        #panel="uiPopover"
        label="Switch organization"
        i18n-label
        class="max-h-[calc(100dvh-2rem)] w-110 max-w-[calc(100vw-2rem)] gap-1.5 p-3"
        (closed)="query.set('')"
      >
        <div class="relative">
          <ui-icon
            class="pointer-events-none absolute top-4 left-3.5 text-muted"
            [size]="16"
            path="M7 12a5 5 0 100-10 5 5 0 000 10zM14 14l-3.5-3.5"
          />
          <input
            uiInput
            type="search"
            class="pl-10"
            data-autofocus
            autocomplete="off"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            [attr.aria-controls]="listId"
            [attr.aria-activedescendant]="active()"
            placeholder="Search organizations"
            i18n-placeholder
            aria-label="Search organizations"
            i18n-aria-label
            [value]="query()"
            (input)="search($event)"
            (keydown)="onKeydown($event)"
          />
        </div>
        <div
          #list
          role="listbox"
          [id]="listId"
          aria-label="Organizations"
          i18n-aria-label
          class="flex max-h-96 min-h-0 flex-col gap-1 overflow-y-auto"
        >
          @for (section of sections(); track section.id) {
            <div role="group" [attr.aria-labelledby]="section.id" class="flex flex-col gap-0.5">
              <span
                [id]="section.id"
                class="px-2.5 pt-2 pb-1 font-mono text-xs tracking-widest text-muted uppercase"
                >{{ section.label }}</span
              >
              @for (organization of section.organizations; track organization.id) {
                <!--
                  Options never take focus: the search field keeps it and the arrow keys and Enter
                  work there, as the combobox pattern has it.
                -->
                <!-- eslint-disable-next-line @angular-eslint/template/click-events-have-key-events, @angular-eslint/template/interactive-supports-focus -->
                <div
                  role="option"
                  [id]="optionId(organization)"
                  [attr.aria-selected]="active() === optionId(organization)"
                  [attr.aria-current]="organization.id === current.id ? 'true' : null"
                  [class]="
                    active() === optionId(organization) ? activeOptionClasses : optionClasses
                  "
                  (pointermove)="active.set(optionId(organization))"
                  (click)="choose(organization)"
                >
                  <span [class]="chipClasses" class="size-9" aria-hidden="true">{{
                    initials(organization.name)
                  }}</span>
                  <span class="flex min-w-0 flex-1 flex-col leading-snug">
                    <!-- Wrapped, not cut: long names of one group often differ only at the end. -->
                    <span class="break-words">{{ organization.name }}</span>
                    <span class="text-xs font-semibold text-muted">{{
                      role(organization.role)
                    }}</span>
                  </span>
                  @if (organization.id === current.id) {
                    <ui-icon class="text-accent" path="M3 8.5l3 3 7-7" />
                    <!-- Not every screen reader reads aria-current on an option. -->
                    <span class="sr-only" i18n>(current)</span>
                  }
                </div>
              }
            </div>
          }
        </div>
        <!-- Read out as the user types, since focus stays in the search field. -->
        <p role="status" [class.sr-only]="matches() > 0" class="px-2.5 py-3 text-sm text-muted">
          @if (query().trim()) {
            @if (matches() === 0) {
              <ng-container i18n>Nothing found.</ng-container>
            } @else {
              <ng-container i18n>{matches(), plural,
                =1 {1 organization found}
                other {{{ matches() }} organizations found}
              }</ng-container>
            }
          }
        </p>
        <hr class="mx-1 border-subtle" />
        <div class="flex items-center justify-between gap-2">
          <a routerLink="/organizations/new" [class]="createClasses" (click)="followCreate($event)">
            <ui-icon [size]="16" path="M8 3v10M3 8h10" />
            <span i18n>Create organization</span>
          </a>
          <!-- Keyboard hints for sighted users; the combobox role tells screen readers the same. -->
          <span
            class="flex items-center gap-1 px-1.5 text-xs whitespace-nowrap text-muted max-sm:hidden"
            aria-hidden="true"
          >
            <kbd class="font-mono">↑↓</kbd><span i18n>select</span><span>·</span>
            <kbd class="font-mono">↵</kbd><span i18n>open</span><span>·</span>
            <kbd class="font-mono">Esc</kbd>
          </span>
        </div>
      </ui-popover>
    }
  `,
})
export class OrganizationSwitcher {
  /** Another organization than the current one was picked. */
  readonly picked = output<UserOrganization>();
  /** The link to create an organization was followed, so the drawer can close. */
  readonly linkFollowed = output();

  private readonly organizations = inject(Organizations);
  private readonly injector = inject(Injector);
  private readonly panel = viewChild<UiPopover>('panel');
  private readonly list = viewChild<ElementRef<HTMLElement>>('list');

  protected readonly current = this.organizations.current;
  protected readonly query = signal('');
  /** The id of the option the arrow keys are on. */
  protected readonly active = signal<string | null>(null);
  protected readonly listId = `organization-list-${nextId++}`;
  private readonly prefix = `organization-${nextId++}`;

  // In the app's language, so the German build sorts umlauts as German readers expect.
  private readonly collator = new Intl.Collator(inject(LOCALE_ID));
  private readonly sorted = computed(() =>
    [...this.organizations.all()].sort((a, b) => this.collator.compare(a.name, b.name)),
  );
  protected readonly sections = computed<Section[]>(() => {
    const query = searchable(this.query());
    if (query) {
      const found = this.sorted().filter((o) => searchable(o.name).includes(query));
      return found.length > 0
        ? [{ id: `${this.prefix}-found`, label: $localize`Results`, organizations: found }]
        : [];
    }
    const recent = this.organizations.recent().slice(0, RECENT_SHOWN);
    const rest = this.sorted().filter((o) => !recent.includes(o));
    return [
      { id: `${this.prefix}-recent`, label: $localize`Recently opened`, organizations: recent },
      { id: `${this.prefix}-more`, label: $localize`More organizations`, organizations: rest },
    ].filter((section) => section.organizations.length > 0);
  });
  private readonly options = computed(() => this.sections().flatMap((s) => s.organizations));
  protected readonly matches = computed(() => this.options().length);

  protected readonly initials = initials;
  protected readonly role = roleLabel;
  protected readonly cardClasses = `flex h-13 min-w-0 cursor-pointer items-center gap-2.5 rounded-md border border-line-strong bg-surface pr-3 pl-2 text-left hover:bg-ground aria-expanded:border-ink ${FOCUS_OUTLINE}`;
  protected readonly chipClasses =
    'flex shrink-0 items-center justify-center rounded-sm bg-subtle font-display text-xs font-extrabold text-ink';
  protected readonly optionClasses =
    'flex cursor-pointer items-center gap-3 rounded-sm px-2.5 py-2 text-sm font-bold text-ink hover:bg-ground';
  // The arrow keys' position must stand out like focus (3:1); the background alone is the hover.
  protected readonly activeOptionClasses = `${this.optionClasses} bg-ground outline-2 -outline-offset-2 outline-accent`;
  protected readonly createClasses = `flex items-center gap-2 rounded-sm px-2.5 py-2 text-sm font-bold text-accent hover:bg-ground hover:text-accent-strong ${FOCUS_OUTLINE_INSET}`;

  constructor() {
    // On opening and after every keystroke: the current organization, else the first match.
    effect(() => {
      const options = this.options();
      if (!this.panel()?.opened()) {
        return;
      }
      const current = options.find((o) => o.id === this.current()?.id);
      const first = this.query().trim() ? options[0] : (current ?? options[0]);
      this.active.set(first ? this.optionId(first) : null);
    });
    // Keeps the option the arrow keys reached in view in a long list. After rendering: on opening,
    // the panel is still hidden when the option is chosen, and a hidden list does not scroll.
    effect(() => {
      const id = this.active();
      if (id) {
        afterNextRender(
          () =>
            this.list()
              ?.nativeElement.querySelector(`#${id}`)
              ?.scrollIntoView({ block: 'nearest' }),
          { injector: this.injector },
        );
      }
    });
  }

  protected optionId(organization: UserOrganization): string {
    return `${this.prefix}-${organization.id}`;
  }

  protected search(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  protected onKeydown(event: KeyboardEvent): void {
    // Keys that pick a character in an input method (Japanese, Chinese) are not for the list.
    if (event.isComposing) {
      return;
    }
    const options = this.options();
    const index = options.findIndex((o) => this.optionId(o) === this.active());
    const move = (to: number) => {
      event.preventDefault();
      const target = options[Math.max(0, Math.min(options.length - 1, to))];
      if (target) {
        this.active.set(this.optionId(target));
      }
    };
    switch (event.key) {
      case 'ArrowDown':
        move(index + 1);
        break;
      case 'ArrowUp':
        move(index - 1);
        break;
      case 'Enter':
        if (index >= 0) {
          event.preventDefault();
          this.choose(options[index]);
        }
        break;
    }
  }

  protected followCreate(event: MouseEvent): void {
    if (opensInPlace(event)) {
      // Back to the card, which stays on screen, rather than to the link the panel hides.
      this.panel()?.close(true);
      this.linkFollowed.emit();
    }
  }

  protected choose(organization: UserOrganization): void {
    this.panel()?.close(true);
    if (organization.id !== this.current()?.id) {
      this.picked.emit(organization);
    }
  }
}

/** "Müller Bau GmbH" is MB: the first letters of the first two words, skipping numbers. */
export function initials(name: string): string {
  const words = name.split(/\s+/).filter((word) => /^\p{L}/u.test(word));
  const letters = words.slice(0, 2).map(firstCharacter).join('');
  return (letters || firstCharacter(name.trim())).toLocaleUpperCase();
}

// Whole characters, not UTF-16 halves, e.g. for a name starting with an emoji.
function firstCharacter(text: string): string {
  return Array.from(text)[0] ?? '';
}

/**
 * "Müller" is found by "muller" and "MÜLLER": case and accents do not matter. Not lowercased by the
 * browser's locale: in Turkish, "I" would become a dotless "ı" that "i" does not match.
 */
function searchable(text: string): string {
  return text
    .trim()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}
