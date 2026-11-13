import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { Account } from '../auth/account';
import { UiIcon, UiMenu, UiMenuItem, UiMenuSeparator, UiMenuTrigger } from '../ui';
import { FOCUS_OUTLINE } from '../ui/focus';

/**
 * The user's avatar and email address in the header, opening the account menu. Until users have
 * names (#159), the email address is how the user is shown. My account, Password and security and
 * Notifications join the menu with their pages.
 */
@Component({
  selector: 'app-account-menu',
  imports: [UiIcon, UiMenu, UiMenuItem, UiMenuSeparator, UiMenuTrigger],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0' },
  template: `
    <button type="button" [class]="triggerClasses" [uiMenuTrigger]="menu">
      <span [class]="avatarClasses" class="size-8 text-xs" aria-hidden="true">{{ initial() }}</span>
      <!-- On phones only the avatar shows, leaving the room to the organization; the name stays. -->
      <span class="truncate text-sm font-bold max-sm:sr-only">{{ email() ?? fallbackLabel }}</span>
      <ui-icon class="text-muted" [size]="16" path="M4 6l4 4 4-4" />
    </button>
    <ui-menu #menu="ngMenu" align="end" class="w-70" (itemSelected)="choose($event)">
      @if (email(); as email) {
        <!-- Repeats the button's text, which screen readers have already heard. -->
        <div class="flex min-w-0 items-center gap-3 px-2.5 pt-1.5 pb-2" aria-hidden="true">
          <span [class]="avatarClasses" class="size-10 text-sm">{{ initial() }}</span>
          <span class="truncate text-sm text-muted">{{ email }}</span>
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

  protected readonly email = computed(() => this.account.current()?.email ?? null);
  protected readonly initial = computed(() => this.email()?.charAt(0).toUpperCase() ?? '');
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
