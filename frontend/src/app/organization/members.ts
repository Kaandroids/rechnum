import { DatePipe, DOCUMENT } from '@angular/common';
import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Member, MembersService } from '../api';
import { ApiFailure, apiFailure, apiFailureMessage } from '../auth/api-failure';
import { avatarLetters, displayName, hasName } from '../auth/person';
import { Session } from '../auth/session';
import { UiAlert, UiButton, UiDialogs, UiHeading, UiIcon, UiSelect } from '../ui';
import { InviteMember } from './invite-member';
import { OpenInvitations } from './open-invitations';
import { FOCUS_OUTLINE_INSET } from '../ui/focus';
import { Organizations } from './organizations';
import { compareRoles, roleLabel, ROLES } from './roles';

/**
 * Who works in the organization and with which role. A member is shown by name with the email
 * address below; accounts from before names were asked for (#159) are shown by their address.
 */
@Component({
  selector: 'app-members',
  imports: [
    DatePipe,
    InviteMember,
    OpenInvitations,
    UiAlert,
    UiButton,
    UiHeading,
    UiIcon,
    UiSelect,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-8' },
  template: `
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div class="flex flex-col gap-2">
        <h1 uiHeading i18n>Members</h1>
        <p class="text-muted" i18n>
          Who works in {{ organizations.current()?.name }} and with which role.
        </p>
        <!--
          There from the start: screen readers read what appears in a live region, but often not
          a new region that arrives with its text.
        -->
        <div id="invite-notice" aria-live="polite">
          @if (notice(); as notice) {
            <ui-alert class="max-w-xl" tone="success">{{ notice }}</ui-alert>
          }
        </div>
        <!-- There from the start as well, so a refusal is read out though focus stays put. -->
        <div aria-live="assertive">
          @if (actionFailure(); as message) {
            <ui-alert class="max-w-xl">{{ message }}</ui-alert>
          }
        </div>
      </div>
      @if (canInvite() && !inviting()) {
        <button #inviteButton uiButton="accent" type="button" (click)="openInvite()">
          <ui-icon [size]="16" path="M8 3v10M3 8h10" />
          <span i18n>Invite member</span>
        </button>
      }
    </div>
    <!-- Closed as well when the user may no longer invite, e.g. after a change of role. -->
    @if (inviting() && canInvite()) {
      <app-invite-member (sent)="invited($event)" (cancelled)="closeInvite()" />
    }
    @if (failed()) {
      <ui-alert class="max-w-xl" i18n>We could not load the members. Please try again.</ui-alert>
      <div>
        <!-- Stays while it retries, so focus is not lost with it. -->
        <button
          #retryButton
          uiButton="secondary"
          type="button"
          [attr.aria-disabled]="loading() || null"
          (click)="retry()"
          i18n
        >
          Try again
        </button>
      </div>
    } @else if (members(); as members) {
      <!-- Not named itself: the table region inside carries the heading, once. -->
      <section class="overflow-hidden rounded-lg border border-subtle bg-surface">
        <h2
          #heading
          id="members-heading"
          tabindex="-1"
          class="px-8 pt-6 pb-2 font-display text-xl font-extrabold outline-none"
          i18n
        >
          {members.length, plural, =1 {1 member} other {{{ members.length }} members}}
        </h2>
        @if (!canInvite()) {
          <!-- Why the page offers nothing to change (#182). -->
          <p class="px-8 pb-2 text-sm text-muted" i18n>
            Owners and administrators can manage members.
          </p>
        }
        <!--
          Scrolls sideways on narrow screens rather than squeezing the columns; focusable then, so
          the keyboard can scroll it too, and no extra tab stop when everything fits.
        -->
        <div
          #scroller
          class="overflow-x-auto"
          [class]="focusOutline"
          [attr.tabindex]="scrollable() ? 0 : null"
          role="region"
          aria-labelledby="members-heading"
        >
          <table class="w-full min-w-180 border-collapse">
            <thead>
              <tr class="text-left font-mono text-xs tracking-widest text-muted uppercase">
                <th scope="col" class="px-8 py-3 font-medium" i18n>Member</th>
                <th scope="col" class="px-4 py-3 font-medium" i18n>Role</th>
                <th scope="col" class="px-4 py-3 font-medium" i18n>Member since</th>
                <th scope="col" class="px-8 py-3"><span class="sr-only" i18n>Actions</span></th>
              </tr>
            </thead>
            <tbody>
              @for (member of members; track member.userId) {
                <tr class="border-t border-subtle">
                  <td class="px-8 py-4">
                    <span class="flex items-center gap-3">
                      <span
                        class="flex size-9 shrink-0 items-center justify-center rounded-full bg-subtle text-sm font-extrabold"
                        aria-hidden="true"
                        >{{ avatarLetters(member) }}</span
                      >
                      <span class="flex min-w-0 flex-col">
                        <span class="font-bold break-words">{{ displayName(member) }}</span>
                        @if (hasName(member)) {
                          <span class="text-sm text-muted break-all">{{ member.email }}</span>
                        }
                      </span>
                      @if (member.userId === session.userId()) {
                        <span
                          class="shrink-0 rounded-full bg-marker px-2 py-0.5 text-xs font-bold"
                          i18n
                          >You</span
                        >
                      }
                    </span>
                  </td>
                  <td class="px-4 py-4 text-sm font-semibold">
                    @if (mayChangeRole(member)) {
                      <!--
                        Choosing only prepares the change and Save applies it: on Windows and Linux
                        the arrow keys choose in a closed select, one role after the other.
                      -->
                      <span class="flex flex-wrap items-center gap-2">
                        <select
                          uiSelect
                          class="h-10 w-48"
                          [id]="'role-' + member.userId"
                          [attr.aria-label]="roleFieldLabel(member)"
                          (change)="prepareRole(member, $event)"
                        >
                          @for (choice of organizations.grantableRoles(); track choice) {
                            <option [value]="choice" [selected]="choice === shownRole(member)">
                              {{ role(choice) }}
                            </option>
                          }
                        </select>
                        @if (drafts()[member.userId]) {
                          <button
                            uiButton="secondary"
                            size="small"
                            type="button"
                            [id]="'save-role-' + member.userId"
                            [attr.aria-disabled]="busy() || null"
                            [attr.aria-label]="saveRoleLabel(member)"
                            (click)="changeRole(member)"
                            i18n
                          >
                            Save
                          </button>
                        }
                      </span>
                    } @else {
                      {{ role(member.role) }}
                    }
                  </td>
                  <td class="px-4 py-4 text-sm text-muted">
                    {{ member.joinedAt | date: 'mediumDate' }}
                  </td>
                  <td class="px-8 py-4 text-right">
                    @if (member.userId === session.userId()) {
                      @if (!lastOwner(member)) {
                        <button
                          uiButton="danger-text"
                          size="small"
                          type="button"
                          [attr.aria-disabled]="busy() || null"
                          [attr.aria-label]="leaveLabel()"
                          (click)="leave()"
                          i18n
                        >
                          Leave
                        </button>
                      }
                    } @else if (mayRemove(member)) {
                      <button
                        uiButton="danger-text"
                        size="small"
                        type="button"
                        [attr.aria-disabled]="busy() || null"
                        [attr.aria-label]="removeLabel(member)"
                        (click)="remove(member)"
                        i18n
                      >
                        Remove
                      </button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <!-- The backend enforces it; saying so up front spares owners a refused action. -->
        <p class="border-t border-subtle px-8 pt-4 pb-6 text-sm text-muted">
          @if (owners() === 1) {
            <ng-container i18n
              >The organization needs at least one owner: make another member an owner before the
              last one leaves.</ng-container
            >
          } @else {
            <ng-container i18n>The organization always needs at least one owner.</ng-container>
          }
        </p>
      </section>
    } @else {
      <p role="status" class="text-muted" i18n>Loading members…</p>
    }
    @if (canInvite()) {
      <app-open-invitations />
    }
  `,
})
export class Members {
  protected readonly organizations = inject(Organizations);
  protected readonly session = inject(Session);
  private readonly api = inject(MembersService);

  private readonly loaded = signal<Member[] | null>(null);
  protected readonly failed = signal(false);
  protected readonly members = computed(() => {
    const members = this.loaded();
    return members
      ? // Stable: within a role, the server's order, which is who joined first.
        [...members].sort((a, b) => compareRoles(a.role, b.role))
      : null;
  });
  protected readonly owners = computed(
    () => this.loaded()?.filter((member) => member.role === 'OWNER').length ?? 0,
  );
  protected readonly role = roleLabel;
  protected readonly displayName = displayName;
  protected readonly hasName = hasName;
  protected readonly avatarLetters = avatarLetters;
  protected readonly focusOutline = FOCUS_OUTLINE_INSET;

  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly retryButton = viewChild<ElementRef<HTMLElement>>('retryButton');
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  protected readonly loading = signal(false);
  private readonly inviteButton = viewChild<ElementRef<HTMLButtonElement>>('inviteButton');
  private readonly openInvitations = viewChild(OpenInvitations);
  protected readonly canInvite = computed(
    () => this.organizations.current()?.permissions.includes('MANAGE_MEMBERS') ?? false,
  );
  protected readonly inviting = signal(false);
  /** Roles chosen in a member's select but not saved yet, by member. */
  protected readonly drafts = signal<Record<string, Member.RoleEnum>>({});
  /** What the last action did, said on the page. */
  protected readonly notice = signal<string | null>(null);
  protected readonly actionFailure = signal<string | null>(null);
  /** While changing a role, removing, leaving or asking about it, so no second action starts. */
  protected readonly busy = signal(false);
  private readonly dialogs = inject(UiDialogs);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly scrollable = signal(false);

  constructor() {
    void this.load();
    effect((onCleanup) => {
      const element = this.scroller()?.nativeElement;
      if (!element) {
        return;
      }
      const observer = new ResizeObserver(() =>
        this.scrollable.set(element.scrollWidth > element.clientWidth),
      );
      observer.observe(element);
      onCleanup(() => observer.disconnect());
    });
  }

  /** The last owner can neither leave nor be removed: the organization always needs one. */
  protected lastOwner(member: Member): boolean {
    return member.role === 'OWNER' && this.owners() === 1;
  }

  /**
   * Others than oneself, by those who manage members; owners only by owners. A role this client
   * does not know yet is not the owner's, so it stays removable as the backend allows.
   */
  protected mayRemove(member: Member): boolean {
    return (
      this.canInvite() &&
      (member.role !== 'OWNER' || this.organizations.grantableRoles().includes('OWNER')) &&
      !this.lastOwner(member)
    );
  }

  /** Starts with the visible label, so voice control finds the button by what it shows. */
  protected removeLabel(member: Member): string {
    return $localize`Remove ${displayName(member)}:name:`;
  }

  protected leaveLabel(): string {
    return $localize`Leave ${this.organizations.current()?.name}:organization:`;
  }

  /** Asks first: the member loses access at once. */
  protected async remove(member: Member): Promise<void> {
    if (this.busy()) {
      return;
    }
    const name = displayName(member);
    const organization = this.organizations.current()?.name;
    // Busy from asking to the end, so no other action starts in between.
    this.busy.set(true);
    const confirmed = await this.dialogs.confirm({
      title: $localize`Remove ${name}:name:?`,
      text:
        member.role === 'OWNER'
          ? $localize`${name}:name: loses access to ${organization}:organization: at once. As an owner, ${name}:name: gets an email about it.`
          : $localize`${name}:name: loses access to ${organization}:organization: at once.`,
      action: $localize`Remove`,
    });
    if (!confirmed || this.destroyRef.destroyed) {
      this.busy.set(false);
      return;
    }
    this.notice.set(null);
    this.actionFailure.set(null);
    try {
      await firstValueFrom(this.api.removeMember(member.userId));
      if (this.destroyRef.destroyed) {
        return;
      }
      this.notice.set(
        $localize`${name}:name: no longer has access to ${this.organizations.current()?.name}:organization:.`,
      );
    } catch (error) {
      if (this.destroyRef.destroyed) {
        return;
      }
      this.actionFailure.set(
        await this.memberFailure(
          apiFailure(error),
          $localize`You may no longer remove members of this organization.`,
        ),
      );
    }
    if (this.destroyRef.destroyed) {
      return;
    }
    await this.load();
    this.busy.set(false);
    this.keepFocus();
  }

  /** Asks first: the user loses access at once and needs a new invitation to come back. */
  protected async leave(): Promise<void> {
    const organization = this.organizations.current()?.name;
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    const confirmed = await this.dialogs.confirm({
      title: $localize`Leave ${organization}:organization:?`,
      text: $localize`You lose access to ${organization}:organization: at once. You can only come back with a new invitation.`,
      action: $localize`Leave`,
    });
    if (!confirmed || this.destroyRef.destroyed) {
      this.busy.set(false);
      return;
    }
    this.actionFailure.set(null);
    try {
      // The shell then opens another organization, or the setup when none is left, and this
      // page goes with the left one.
      await this.organizations.leaveCurrent();
    } catch (error) {
      if (!this.destroyRef.destroyed) {
        this.busy.set(false);
        this.actionFailure.set(leaveFailure(apiFailure(error), organization));
        this.keepFocus();
      }
    }
  }

  /**
   * Whom the user may remove, except oneself: the page does not offer changing one's own role. Only
   * to roles this client knows, so the select can show the member's.
   */
  protected mayChangeRole(member: Member): boolean {
    return (
      member.userId !== this.session.userId() &&
      ROLES.includes(member.role) &&
      this.mayRemove(member)
    );
  }

  /** The role chosen but not saved yet, else the member's. */
  protected shownRole(member: Member): Member.RoleEnum {
    return this.drafts()[member.userId] ?? member.role;
  }

  protected prepareRole(member: Member, event: Event): void {
    const role = (event.target as HTMLSelectElement).value as Member.RoleEnum;
    this.drafts.update((drafts) =>
      role === member.role ? without(drafts, member.userId) : { ...drafts, [member.userId]: role },
    );
  }

  protected saveRoleLabel(member: Member): string {
    return $localize`Save the role of ${displayName(member)}:name:`;
  }

  protected roleFieldLabel(member: Member): string {
    return $localize`Role of ${displayName(member)}:name:`;
  }

  /**
   * Changes the role on choosing it. Making someone an owner or taking it away asks first: owners
   * may do everything, and a demoted owner gets an email.
   */
  protected async changeRole(member: Member): Promise<void> {
    const role = this.drafts()[member.userId];
    if (this.busy() || !role) {
      return;
    }
    const name = displayName(member);
    const organization = this.organizations.current()?.name;
    // The select shows the member's role again, unless the change goes through.
    const forget = () => this.drafts.update((drafts) => without(drafts, member.userId));
    this.busy.set(true);
    if (role === 'OWNER' || member.role === 'OWNER') {
      const confirmed = await this.dialogs.confirm(
        role === 'OWNER'
          ? {
              title: $localize`Make ${name}:name: an owner?`,
              text: $localize`${name}:name: may then do everything in ${organization}:organization:, also make and remove owners.`,
              action: $localize`Make owner`,
              tone: 'consequential',
            }
          : {
              title: $localize`Change the role of ${name}:name:?`,
              text: $localize`${name}:name: is then no longer an owner of ${organization}:organization: and gets an email about it.`,
              action: $localize`Change role`,
              tone: 'consequential',
            },
      );
      if (this.destroyRef.destroyed) {
        return;
      }
      if (!confirmed) {
        // The choice stays prepared, to save after all or to choose again.
        this.busy.set(false);
        return;
      }
    }
    this.notice.set(null);
    this.actionFailure.set(null);
    try {
      const changed = await firstValueFrom(this.api.changeMemberRole(member.userId, { role }));
      if (this.destroyRef.destroyed) {
        return;
      }
      this.loaded.update(
        (members) =>
          members?.map((shown) => (shown.userId === changed.userId ? changed : shown)) ?? null,
      );
      forget();
      this.notice.set($localize`${name}:name: is now ${roleLabel(role)}:role:.`);
    } catch (error) {
      if (this.destroyRef.destroyed) {
        return;
      }
      forget();
      const message = await this.memberFailure(
        apiFailure(error),
        $localize`You may no longer change roles in this organization.`,
      );
      // Loading the rights again may have moved the tab to another organization.
      if (this.destroyRef.destroyed) {
        return;
      }
      this.actionFailure.set(message);
      await this.load();
    }
    this.busy.set(false);
    // Save goes with the change; the member's select takes focus, where it is still there.
    this.keepFocus(`role-${member.userId}`);
  }

  private async memberFailure(failure: ApiFailure, forbidden: string): Promise<string> {
    if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Conflict) {
      return $localize`The organization needs another owner first: make another member an owner.`;
    }
    if (failure.kind === 'rejected' && failure.status === HttpStatusCode.NotFound) {
      return $localize`This member has left meanwhile.`;
    }
    if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden) {
      // Rights come with the list of organizations: loaded again, the page hides what the user
      // may no longer do.
      await this.organizations.selectAny().catch(() => undefined);
      return forbidden;
    }
    return apiFailureMessage(failure);
  }

  /**
   * After the page changed under the focused control, e.g. its row or the control went: focus goes
   * to the given element if it is still there, else to the list's heading, or to trying again when
   * the list could not be loaded.
   */
  private keepFocus(preferred?: string): void {
    afterNextRender(
      () => {
        const focused = this.document.activeElement;
        if (focused && focused !== this.document.body && focused.isConnected) {
          return;
        }
        const element = preferred ? this.document.getElementById(preferred) : null;
        if (element) {
          element.focus();
          return;
        }
        (this.failed() ? this.retryButton() : this.heading())?.nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  protected openInvite(): void {
    this.notice.set(null);
    this.actionFailure.set(null);
    this.inviting.set(true);
  }

  protected invited(email: string): void {
    this.notice.set($localize`We have sent an invitation to ${email}:email:.`);
    this.closeInvite();
    // A new invitation, or one renewed with a new role and expiry.
    void this.openInvitations()?.load();
  }

  /** The form goes away, so focus returns to the button that opened it. */
  protected closeInvite(): void {
    this.inviting.set(false);
    afterNextRender(() => this.inviteButton()?.nativeElement.focus(), { injector: this.injector });
  }

  /** After a failure: the list takes the place of the button, so focus moves on to it. */
  protected async retry(): Promise<void> {
    if (this.loading()) {
      return;
    }
    await this.load();
    if (this.loaded()) {
      afterNextRender(() => this.heading()?.nativeElement.focus(), { injector: this.injector });
    }
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    try {
      // The page is created anew for each organization (shell.ts), so it never shows another's.
      this.loaded.set(await firstValueFrom(this.api.listMembers()));
      this.failed.set(false);
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === HttpStatusCode.Forbidden) {
        // Removed from the organization meanwhile: a fresh token finds out, and the shell moves
        // the user to another organization and says why. Trying again here could never work.
        await this.session.refresh();
        return;
      }
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }
}

/** Refusals of leaving, worded for the user's own membership. */
function leaveFailure(failure: ApiFailure, organization: string | undefined): string {
  if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Conflict) {
    return $localize`You are the last owner of ${organization}:organization:: make another member an owner before you leave.`;
  }
  if (
    failure.kind === 'rejected' &&
    (failure.status === HttpStatusCode.Forbidden || failure.status === HttpStatusCode.NotFound)
  ) {
    return $localize`You are no longer a member of ${organization}:organization:.`;
  }
  return apiFailureMessage(failure);
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const rest = { ...record };
  delete rest[key];
  return rest;
}
