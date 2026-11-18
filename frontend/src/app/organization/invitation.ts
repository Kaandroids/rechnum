import { Dialog } from '@angular/cdk/dialog';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { HttpStatusCode } from '@angular/common/http';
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
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { InvitationPreview, InvitationsService, UserOrganization } from '../api';
import { Account } from '../auth/account';
import { form, submit } from '@angular/forms/signals';
import { ApiFailure, apiFailure, apiFailureMessage } from '../auth/api-failure';
import { AuthLayout, AuthSample } from '../auth/auth-layout';
import {
  NewAccount,
  NewAccountFields,
  newAccountRequest,
  newAccountRules,
} from '../auth/new-account';
import { Session } from '../auth/session';
import { UiAlert, UiButton, UiDialogs, UiHeading, UiMarker } from '../ui';
import { initials } from './initials';
import { Organizations } from './organizations';
import { roleHint, roleLabel } from './roles';

type State = 'loading' | 'ready' | 'invalid' | 'failed' | 'declined' | 'registered';

/**
 * The page the emailed invitation link opens (`/invitations?token=…`, OrganizationMailer in the
 * backend): which organization invites whom with which role, and until when. Invalid, expired,
 * withdrawn and used links all look the same to the backend, so they share one page.
 */
@Component({
  selector: 'app-invitation',
  imports: [
    AuthLayout,
    AuthSample,
    DatePipe,
    NewAccountFields,
    NgTemplateOutlet,
    RouterLink,
    UiAlert,
    UiButton,
    UiHeading,
    UiMarker,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-auth-layout>
      @switch (state()) {
        @case ('loading') {
          <p role="status" class="text-muted" i18n>Loading the invitation…</p>
        }
        @case ('invalid') {
          <div class="flex flex-col gap-5">
            <h1 #heading uiHeading tabindex="-1" class="outline-none" i18n>
              This link no longer works
            </h1>
            <!-- 7 days: InvitationService.VALIDITY in the backend; change both together. -->
            <p class="text-muted" i18n>
              An invitation is valid for 7 days and can be used once. It may have been withdrawn or
              accepted already. Ask the person who invited you for a new invitation.
            </p>
            <div>
              @if (session.authenticated()) {
                <a uiButton="secondary" routerLink="/" i18n>Go to rechnum</a>
              } @else {
                <a uiButton="secondary" routerLink="/login" i18n>Go to sign in</a>
              }
            </div>
          </div>
        }
        @case ('declined') {
          <div class="flex flex-col gap-5">
            <h1 #heading uiHeading tabindex="-1" class="outline-none" i18n>Invitation declined</h1>
            <p class="text-muted" i18n>
              {{ preview()?.organizationName }} sees that you declined. The link no longer works.
            </p>
            @if (session.authenticated()) {
              <div>
                <a uiButton="secondary" routerLink="/" i18n>Go to rechnum</a>
              </div>
            } @else if (hasAccount()) {
              <div>
                <a uiButton="secondary" routerLink="/login" i18n>Go to sign in</a>
              </div>
            }
          </div>
        }
        @case ('registered') {
          <!-- Only when the new session could not be taken up: account and membership exist. -->
          <div class="flex flex-col gap-5">
            <h1 #heading uiHeading tabindex="-1" class="outline-none" i18n>
              Your account is <mark uiMarker>ready.</mark>
            </h1>
            <p class="text-muted" i18n>
              You are a member of {{ preview()?.organizationName }}. Sign in to open it.
            </p>
            <div>
              <a uiButton routerLink="/login" i18n>Sign in</a>
            </div>
          </div>
        }
        @case ('failed') {
          <div class="flex flex-col gap-5">
            <ui-alert>{{ failureMessage() }}</ui-alert>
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
          </div>
        }
        @case ('ready') {
          @if (preview(); as invitation) {
            <div class="flex flex-col gap-8">
              <div class="flex flex-col gap-3">
                <span class="font-mono text-xs tracking-widest text-muted uppercase" i18n
                  >Invitation</span
                >
                <h1 #heading uiHeading tabindex="-1" class="break-words outline-none" i18n>
                  {{ invitation.organizationName }} invites <mark uiMarker>you.</mark>
                </h1>
                <p class="text-muted" i18n>
                  As <strong class="text-ink">{{ role(invitation.role) }}</strong
                  >, for <strong class="break-all text-ink">{{ invitation.email }}</strong
                  >.
                </p>
                <!-- Also on the right, but that side is decoration and missing on small screens. -->
                @if (hint(invitation.role); as hint) {
                  <p class="text-muted">{{ hint }}</p>
                }
                <p class="text-muted" i18n>
                  The link works until {{ invitation.expiresAt | date: 'mediumDate' }},
                  {{ invitation.expiresAt | date: 'shortTime' }}.
                </p>
              </div>
              @if (session.authenticated()) {
                @if (wrongAccount()) {
                  <div class="flex flex-col gap-5">
                    @if (account.current(); as current) {
                      <ui-alert tone="attention" i18n
                        >This invitation is for
                        <strong class="break-all">{{ invitation.email }}</strong
                        >. You are signed in as
                        <strong class="break-all">{{ current.email }}</strong
                        >.</ui-alert
                      >
                    } @else {
                      <!-- The page could not load the account; the backend said it is another. -->
                      <ui-alert tone="attention" i18n
                        >This invitation is for another email address than the one you are signed in
                        with.</ui-alert
                      >
                    }
                    @if (answerFailure(); as message) {
                      <ui-alert>{{ message }}</ui-alert>
                    }
                    <div>
                      <button
                        #switchButton
                        uiButton
                        type="button"
                        [attr.aria-disabled]="busy() || null"
                        (click)="switchAccount()"
                        i18n
                      >
                        Sign out and continue with the right address
                      </button>
                    </div>
                  </div>
                } @else {
                  <div class="flex flex-col gap-5">
                    @if (account.name(); as name) {
                      <p i18n>
                        You are signed in as <strong class="break-words">{{ name }}</strong
                        >. Once you accept, you work in {{ invitation.organizationName }} straight
                        away.
                      </p>
                    }
                    @if (answerFailure(); as message) {
                      <ui-alert>{{ message }}</ui-alert>
                    }
                    <div class="flex flex-wrap gap-3">
                      @if (alreadyMember()) {
                        <a uiButton="secondary" routerLink="/" i18n>Go to rechnum</a>
                      } @else {
                        <button
                          uiButton
                          type="button"
                          [attr.aria-disabled]="busy() || null"
                          (click)="accept()"
                          i18n
                        >
                          Accept invitation
                        </button>
                        <!-- A member already after a half-finished accept: only opening it is left. -->
                        @if (!joined()) {
                          <button
                            uiButton="secondary"
                            type="button"
                            [attr.aria-disabled]="busy() || null"
                            (click)="decline()"
                            i18n
                          >
                            Decline
                          </button>
                        }
                      }
                    </div>
                  </div>
                }
              } @else if (hasAccount()) {
                <div class="flex flex-col gap-5">
                  <p i18n>
                    This address already has an account. Sign in, and you come back here to accept
                    the invitation.
                  </p>
                  @if (answerFailure(); as message) {
                    <ui-alert>{{ message }}</ui-alert>
                  }
                  <div>
                    <a
                      #signInLink
                      uiButton
                      routerLink="/login"
                      [queryParams]="{ returnUrl: returnUrl() }"
                      i18n
                      >Sign in</a
                    >
                  </div>
                  <ng-container [ngTemplateOutlet]="declineAsLink" />
                </div>
              } @else {
                <form class="flex flex-col gap-6" novalidate (submit)="onRegister($event)">
                  <p i18n>
                    This address has no account yet. Create it now, and you join straight away.
                  </p>
                  @if (answerFailure(); as message) {
                    <ui-alert>{{ message }}</ui-alert>
                  }
                  <app-new-account-fields [account]="accountForm" />
                  <div>
                    <!-- Not disabled natively: that would take focus from the pressed button. -->
                    <button uiButton type="submit" [attr.aria-disabled]="busy() || null" i18n>
                      Create account and join
                    </button>
                  </div>
                </form>
                <ng-container [ngTemplateOutlet]="declineAsLink" />
              }
              <!--
                Declining needs no account: someone who does not want to join need not sign up. Its
                failures show where the branch shows its own.
              -->
              <ng-template #declineAsLink>
                <div>
                  <button
                    uiButton="text"
                    type="button"
                    [attr.aria-disabled]="busy() || null"
                    (click)="decline()"
                    i18n
                  >
                    Decline invitation
                  </button>
                </div>
              </ng-template>
            </div>
          }
        }
      }
      <!--
        Always filled: a slot decides once whether it shows the layout's own picture. The invitation
        only while it can be answered; a declined or dead link would contradict its "valid until".
      -->
      <div authAside class="flex w-full max-w-md justify-center">
        @if (state() === 'ready' ? preview() : null; as invitation) {
          <div class="flex w-full max-w-sm flex-col gap-4">
            <div class="flex -rotate-2 flex-col gap-5 rounded-lg bg-surface p-7 shadow-card">
              <div class="flex items-center gap-3.5">
                <span
                  class="flex size-12 shrink-0 items-center justify-center rounded-md bg-subtle font-display text-lg font-extrabold"
                  >{{ initials(invitation.organizationName) }}</span
                >
                <span class="flex min-w-0 flex-col gap-0.5">
                  <span class="font-display text-xl font-extrabold break-words">{{
                    invitation.organizationName
                  }}</span>
                  <span class="text-sm text-muted" i18n
                    >Your role: {{ role(invitation.role) }}</span
                  >
                </span>
              </div>
              @if (hint(invitation.role); as hint) {
                <div class="h-px bg-line"></div>
                <p class="text-sm">{{ hint }}</p>
              }
            </div>
            <div
              class="ml-8 flex items-center gap-2.5 rounded-md bg-night-raised px-4 py-3 text-sm font-semibold text-white"
            >
              <span class="size-2.5 shrink-0 rounded-full bg-marker"></span>
              <!-- With the time: the link ends seven days after it was sent, not at the end of a day. -->
              <span i18n
                >Link valid until {{ invitation.expiresAt | date: 'mediumDate' }},
                {{ invitation.expiresAt | date: 'shortTime' }}</span
              >
            </div>
          </div>
        } @else {
          <app-auth-sample />
        }
      </div>
    </app-auth-layout>
  `,
})
export class Invitation {
  protected readonly session = inject(Session);
  private readonly api = inject(InvitationsService);
  /** From the link's query; the page loads anew when another invitation link is opened on it. */
  readonly token = input<string>();

  protected readonly preview = signal<InvitationPreview | null>(null);
  private readonly ended = signal<'invalid' | 'failed' | 'declined' | 'registered' | null>(null);
  protected readonly loading = signal(false);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly injector = inject(Injector);
  /** Why loading failed, e.g. how long to wait after too many attempts. */
  protected readonly failureMessage = signal<string | null>(null);
  protected readonly state = computed<State>(
    () => this.ended() ?? (this.preview() ? 'ready' : 'loading'),
  );
  protected readonly role = roleLabel;
  protected readonly hint = roleHint;
  protected readonly initials = initials;

  protected readonly account = inject(Account);
  private readonly organizations = inject(Organizations);
  private readonly dialogs = inject(UiDialogs);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = inject(Dialog);
  /** While accepting, declining or signing out, so none of them is sent twice. */
  protected readonly busy = signal(false);
  /** Why answering failed, shown above the button. */
  protected readonly answerFailure = signal<string | null>(null);
  /** Joined, but not opened yet: trying again only opens it. */
  protected readonly joined = signal<UserOrganization | null>(null);
  /** The backend said the invitation is for another account than the signed-in one. */
  private readonly refused = signal(false);
  /** The account is a member already, so there is nothing left to accept. */
  protected readonly alreadyMember = signal(false);
  private readonly switchButton = viewChild<ElementRef<HTMLElement>>('switchButton');
  /** Signed in with another address than the invited one (#184). */
  protected readonly wrongAccount = computed(() => {
    const invitation = this.preview();
    const current = this.account.current();
    // Both come from the backend, which stores addresses in lower case.
    return this.refused() || (!!invitation && !!current && current.email !== invitation.email);
  });

  constructor() {
    // Outside the shell: its question closes here when the session ends meanwhile.
    this.destroyRef.onDestroy(this.session.onEnd(() => this.dialog.closeAll()));
    effect(() => {
      const token = this.token();
      untracked(() => void this.load(token));
    });
  }

  protected async retry(): Promise<void> {
    if (!this.loading()) {
      await this.load(this.token(), true);
    }
  }

  private readonly model = signal<NewAccount>({ firstName: '', lastName: '', password: '' });
  protected readonly accountForm = form(this.model, newAccountRules);
  /** The address got an account since the page loaded: signing in is what is left. */
  private readonly accountExists = signal(false);
  protected readonly hasAccount = computed(
    () => !!this.preview()?.hasAccount || this.accountExists(),
  );
  private readonly signInLink = viewChild<ElementRef<HTMLElement>>('signInLink');

  protected async onRegister(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.accountForm, async () => {
      await this.register();
      return undefined;
    });
  }

  /** Creates the account, joins and opens the organization (#185): the backend signs in (ADR 0023). */
  private async register(): Promise<void> {
    const token = this.token();
    if (this.busy() || !token) {
      return;
    }
    this.busy.set(true);
    this.answerFailure.set(null);
    // Drops what the tab remembers of an earlier session, e.g. its organization, and answers still
    // on their way for it: the new member's session replaces it.
    await this.session.endForAnotherAccount();
    try {
      await firstValueFrom(
        this.api.registerThroughInvitation({ token, ...newAccountRequest(this.model()) }),
      );
    } catch (error) {
      if (!this.outdated(token)) {
        this.busy.set(false);
        const failure = apiFailure(error);
        if (this.endIfGone(failure)) {
          return;
        }
        if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Conflict) {
          // The page now says the address has an account; focus goes to signing in.
          this.accountExists.set(true);
          afterNextRender(() => this.signInLink()?.nativeElement.focus(), {
            injector: this.injector,
          });
        } else {
          this.answerFailure.set(apiFailureMessage(failure));
        }
      }
      return;
    }
    // Signed in by the backend (ADR 0023), also when the user has left the page meanwhile; the
    // only organization of the new account is what the shell opens.
    const signedIn = await this.session.refresh();
    if (this.outdated(token)) {
      return;
    }
    this.busy.set(false);
    if (signedIn) {
      await this.router.navigateByUrl('/');
    } else {
      this.ended.set('registered');
      this.focusHeading();
    }
  }

  /** A 404 from answering: used, withdrawn or expired since the page loaded. */
  private endIfGone(failure: ApiFailure): boolean {
    if (failure.kind === 'rejected' && failure.status === HttpStatusCode.NotFound) {
      this.ended.set('invalid');
      this.focusHeading();
      return true;
    }
    return false;
  }

  /** Where the sign-in comes back to (#186): this invitation. */
  protected readonly returnUrl = computed(
    () => `/invitations?token=${encodeURIComponent(this.token() ?? '')}`,
  );

  /** Joins the organization and opens it (#184). */
  protected async accept(): Promise<void> {
    const token = this.token();
    if (this.busy() || !token) {
      return;
    }
    this.busy.set(true);
    this.answerFailure.set(null);
    let organization = this.joined();
    try {
      organization ??= await this.organizations.join(token);
    } catch (error) {
      if (!this.outdated(token)) {
        this.busy.set(false);
        this.refuse(apiFailure(error));
      }
      return;
    }
    if (this.outdated(token)) {
      return;
    }
    this.joined.set(organization);
    try {
      await this.organizations.select(organization);
    } catch (error) {
      if (!this.outdated(token)) {
        this.busy.set(false);
        const message = apiFailureMessage(apiFailure(error));
        this.answerFailure.set(
          $localize`You have joined ${organization.name}:organization:, but we could not open it. ${message}:message:`,
        );
      }
      return;
    }
    if (!this.outdated(token)) {
      await this.router.navigateByUrl('/');
      this.busy.set(false);
    }
  }

  /**
   * Declines after asking (#187): the organization sees it and the link stops working, which cannot
   * be undone.
   */
  protected async decline(): Promise<void> {
    const token = this.token();
    const invitation = this.preview();
    if (this.busy() || !token || !invitation) {
      return;
    }
    // Busy while asking too: a second press must not open a second dialog that declines again.
    this.busy.set(true);
    const confirmed = await this.dialogs.confirm({
      title: $localize`Decline the invitation?`,
      text: $localize`${invitation.organizationName}:organization: sees that you declined. The link stops working; to join later, you need a new invitation.`,
      action: $localize`Decline`,
    });
    if (this.outdated(token)) {
      return;
    }
    if (!confirmed) {
      this.busy.set(false);
      return;
    }
    this.answerFailure.set(null);
    try {
      await firstValueFrom(this.api.declineInvitation({ token }));
    } catch (error) {
      if (!this.outdated(token)) {
        this.busy.set(false);
        const failure = apiFailure(error);
        if (!this.endIfGone(failure)) {
          this.answerFailure.set(apiFailureMessage(failure));
        }
      }
      return;
    }
    if (!this.outdated(token)) {
      this.busy.set(false);
      this.ended.set('declined');
      // The page's content changes for good: its new heading is read out.
      this.focusHeading();
    }
  }

  /** Signs out of the other account, so the invited one can sign in and accept. */
  protected async switchAccount(): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.answerFailure.set(null);
    try {
      await this.session.logout();
    } catch (error) {
      // Focus stays on the button to try again.
      this.answerFailure.set(apiFailureMessage(apiFailure(error)));
      this.busy.set(false);
      return;
    }
    // Like every sign-out: the opened organizations point to the user and their clients (GDPR).
    this.organizations.forgetRecent();
    // The invited account signs in and comes back here to accept.
    await this.router.navigate(['/login'], { queryParams: { returnUrl: this.returnUrl() } });
    this.busy.set(false);
  }

  private refuse(failure: ApiFailure): void {
    if (this.endIfGone(failure)) {
      return;
    }
    if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden) {
      this.refused.set(true);
      // The focused Accept button gives way to the sign-out: focus follows, and the notice above it
      // is read on the way.
      afterNextRender(() => this.switchButton()?.nativeElement.focus(), {
        injector: this.injector,
      });
    } else if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Conflict) {
      this.alreadyMember.set(true);
      this.answerFailure.set(
        $localize`You are already a member of ${this.preview()?.organizationName}:organization:.`,
      );
    } else {
      this.answerFailure.set(apiFailureMessage(failure));
    }
  }

  /** Left, or another link opened on the page: an answer for this one no longer applies. */
  private outdated(token: string): boolean {
    return this.destroyRef.destroyed || token !== this.token();
  }

  /** With `retrying`, the failure and its button stay until the answer is there. */
  private async load(token: string | undefined, retrying = false): Promise<void> {
    this.preview.set(null);
    this.joined.set(null);
    this.refused.set(false);
    this.alreadyMember.set(false);
    this.accountExists.set(false);
    // Another link may be for another address: nothing typed for the one before carries over.
    this.accountForm().reset({ firstName: '', lastName: '', password: '' });
    this.answerFailure.set(null);
    // An answer for the link before is dropped, so it does not end what it started.
    this.busy.set(false);
    if (!retrying) {
      this.ended.set(null);
    }
    if (!token) {
      this.ended.set('invalid');
      this.focusHeading();
      return;
    }
    this.loading.set(true);
    try {
      this.preview.set(await firstValueFrom(this.api.previewInvitation({ token })));
      this.ended.set(null);
    } catch (error) {
      const failure = apiFailure(error);
      // Not found covers expired, withdrawn and used links too: the backend does not say which.
      const gone =
        failure.kind === 'rejected' &&
        (failure.status === HttpStatusCode.NotFound ||
          failure.status === HttpStatusCode.BadRequest);
      this.failureMessage.set(gone ? null : apiFailureMessage(failure));
      this.ended.set(gone ? 'invalid' : 'failed');
    } finally {
      this.loading.set(false);
    }
    // A failure keeps focus on the button to try again.
    if (this.ended() !== 'failed') {
      this.focusHeading();
    }
  }

  /**
   * The answer replaces what the page said, which screen readers do not announce: its heading takes
   * focus and is read out.
   */
  private focusHeading(): void {
    afterNextRender(() => this.heading()?.nativeElement.focus(), { injector: this.injector });
  }
}
