import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { Account } from '../auth/account';
import { avatarLetters, displayName, hasName } from '../auth/person';
import { UiIcon, UiMenu, UiMenuItem, UiMenuSeparator, UiMenuTrigger } from '../ui';
import { FOCUS_OUTLINE } from '../ui/focus';

/**
 * The user's avatar and name in the header, opening the account menu; accounts from before names
 * were asked for (#159) are shown by their email address. My account, Password and security and
 * Notifications join the menu with their pages.
 */
@Component({
  selector: 'app-account-menu',
  imports: [UiIcon, UiMenu, UiMenuItem, UiMenuSeparator, UiMenuTrigger],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0' },
  template: `
    <button type="button" [class]="triggerClasses" [uiMenuTrigger]="menu">
      <span [class]="avatarClasses" class="size-8 text-xs" aria-hidden="true">{{ letters() }}</span>
      <!-- On phones only the avatar shows, leaving the room to the page path; the name stays. -->
      <span class="truncate text-sm font-bold max-sm:sr-only"
        >{{ name() ?? fallbackLabel }}
        @if (email(); as email) {
          <!-- The menu's header shows it only to the eye. -->
          <span class="sr-only">({{ email }})</span>
        }
      </span>
      <ui-icon class="text-muted" [size]="16" path="M4 6l4 4 4-4" />
    </button>
    <ui-menu #menu="ngMenu" edge="end" class="w-70" (itemSelected)="choose($event)">
      @if (name(); as name) {
        <!-- Repeats the button's text, which screen readers have already heard. -->
        <div class="flex min-w-0 items-center gap-3 px-2.5 pt-1.5 pb-2" aria-hidden="true">
          <span [class]="avatarClasses" class="size-10 text-sm">{{ letters() }}</span>
          <span class="flex min-w-0 flex-col">
            <!-- Wrapped, not cut: the whole address is shown nowhere else to the eye. -->
            @if (email(); as email) {
              <span class="text-sm font-extrabold break-words">{{ name }}</span>
              <span class="text-sm break-all text-muted">{{ email }}</span>
            } @else {
              <!-- An account without a name, shown by its address. -->
              <span class="text-sm break-all text-muted">{{ name }}</span>
            }
          </span>
        </div>
        <hr uiMenuSeparator />
      }
      <button uiMenuItem type="button" value="sign-out" [disabled]="signingOut()" i18n>
        Sign out
      </button>
    </ui-menu>
  `,
})
export class AccountMenu {
  /** While a sign-out is under way, the item is disabled so it is not sent twice. */
  readonly signingOut = input(false);
  readonly signOut = output();

  private readonly account = inject(Account);

  /** The name, or the email address for an account without one (#159). */
  protected readonly name = computed(() => {
    const current = this.account.current();
    return current ? displayName(current) : null;
  });
  /** Only beside a name; an account without one already shows it as the name. */
  protected readonly email = computed(() => {
    const current = this.account.current();
    return current && hasName(current) ? current.email : null;
  });
  protected readonly letters = computed(() => {
    const current = this.account.current();
    return current ? avatarLetters(current) : '';
  });
  protected readonly fallbackLabel = $localize`Account`;
  protected readonly triggerClasses = `flex min-w-0 cursor-pointer items-center gap-2.5 rounded-md py-1 pr-2 pl-1 hover:bg-subtle aria-expanded:bg-subtle ${FOCUS_OUTLINE}`;
  protected readonly avatarClasses =
    'flex shrink-0 items-center justify-center rounded-full bg-ink font-extrabold text-white';

  protected choose(value: unknown): void {
    if (value === 'sign-out') {
      this.signOut.emit();
    }
  }
}
