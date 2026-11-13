import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  LOCALE_ID,
  output,
} from '@angular/core';
import { UserOrganization } from '../api';
import { Organizations } from '../organization/organizations';
import { roleLabel } from '../organization/roles';
import { UiIcon, UiMenu, UiMenuItem, UiMenuTrigger } from '../ui';
import { FOCUS_OUTLINE } from '../ui/focus';

/**
 * The organization this tab works in, as a card with the user's role there, opening the list of
 * the user's organizations. The shell does the switch, so it can close the drawer and report a
 * failure where the page shows it.
 */
@Component({
  selector: 'app-organization-switcher',
  imports: [UiIcon, UiMenu, UiMenuItem, UiMenuTrigger],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0' },
  template: `
    @if (current(); as current) {
      <button type="button" [class]="cardClasses" [uiMenuTrigger]="menu">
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
      <ui-menu
        #menu="ngMenu"
        class="w-110 max-w-[calc(100vw-2rem)]"
        (itemSelected)="choose($event)"
      >
        @for (organization of sorted(); track organization.id) {
          <button
            uiMenuItem
            type="button"
            [value]="organization.id"
            [searchTerm]="organization.name"
            [attr.aria-current]="organization.id === current.id ? 'true' : null"
          >
            <span [class]="chipClasses" class="size-9" aria-hidden="true">{{
              initials(organization.name)
            }}</span>
            <span class="flex min-w-0 flex-1 flex-col leading-snug">
              <span class="truncate">{{ organization.name }}</span>
              <span class="text-xs font-semibold text-muted">{{ role(organization.role) }}</span>
            </span>
            @if (organization.id === current.id) {
              <ui-icon class="text-accent" path="M3 8.5l3 3 7-7" />
            }
          </button>
        }
      </ui-menu>
    }
  `,
})
export class OrganizationSwitcher {
  /** Another organization than the current one was picked. */
  readonly picked = output<UserOrganization>();

  private readonly organizations = inject(Organizations);

  protected readonly current = this.organizations.current;
  // In the app's language, so the German build sorts umlauts as German readers expect.
  private readonly collator = new Intl.Collator(inject(LOCALE_ID));
  protected readonly sorted = computed(() =>
    [...this.organizations.all()].sort((a, b) => this.collator.compare(a.name, b.name)),
  );
  protected readonly initials = initials;
  protected readonly role = roleLabel;
  protected readonly cardClasses = `flex h-13 min-w-0 cursor-pointer items-center gap-2.5 rounded-md border border-line-strong bg-surface pr-3 pl-2 text-left hover:bg-ground aria-expanded:border-ink ${FOCUS_OUTLINE}`;
  protected readonly chipClasses =
    'flex shrink-0 items-center justify-center rounded-sm bg-subtle font-display text-xs font-extrabold text-ink';

  protected choose(id: unknown): void {
    const organization = this.organizations.all().find((candidate) => candidate.id === id);
    if (organization && organization.id !== this.current()?.id) {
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
