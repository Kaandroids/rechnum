import { DatePipe } from '@angular/common';
import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Member, MembersService } from '../api';
import { avatarLetters, displayName, hasName } from '../auth/person';
import { Session } from '../auth/session';
import { UiAlert, UiButton, UiHeading, UiIcon } from '../ui';
import { InviteMember } from './invite-member';
import { OpenInvitations } from './open-invitations';
import { FOCUS_OUTLINE_INSET } from '../ui/focus';
import { Organizations } from './organizations';
import { compareRoles, roleLabel } from './roles';

/**
 * Who works in the organization and with which role. A member is shown by name with the email
 * address below; accounts from before names were asked for (#159) are shown by their address.
 */
@Component({
  selector: 'app-members',
  imports: [DatePipe, InviteMember, OpenInvitations, UiAlert, UiButton, UiHeading, UiIcon],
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
          @if (invitedTo(); as email) {
            <ui-alert class="max-w-xl" tone="success" i18n
              >We have sent an invitation to {{ email }}.</ui-alert
            >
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
                  <td class="px-4 py-4 text-sm font-semibold">{{ role(member.role) }}</td>
                  <td class="px-4 py-4 text-sm text-muted">
                    {{ member.joinedAt | date: 'mediumDate' }}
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
  private readonly injector = inject(Injector);
  protected readonly loading = signal(false);
  private readonly inviteButton = viewChild<ElementRef<HTMLButtonElement>>('inviteButton');
  private readonly openInvitations = viewChild(OpenInvitations);
  protected readonly canInvite = computed(
    () => this.organizations.current()?.permissions.includes('MANAGE_MEMBERS') ?? false,
  );
  protected readonly inviting = signal(false);
  protected readonly invitedTo = signal<string | null>(null);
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

  protected openInvite(): void {
    this.invitedTo.set(null);
    this.inviting.set(true);
  }

  protected invited(email: string): void {
    this.invitedTo.set(email);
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
