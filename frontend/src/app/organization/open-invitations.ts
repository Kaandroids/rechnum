import { DatePipe } from '@angular/common';
import { HttpStatusCode } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';
import { InvitationsService, OpenInvitation } from '../api';
import { ApiFailure, apiFailure, apiFailureMessage } from '../auth/api-failure';
import { Session } from '../auth/session';
import { UiAlert, UiButton, UiDialogs, UiStatus } from '../ui';
import { roleLabel } from './roles';

/**
 * The invitations not answered yet (#181), for members who manage members: who was invited with
 * which role and until when, to send again, renew once expired, or withdraw. Those declined in the
 * last week are listed too, marked so and without actions (#251).
 */
@Component({
  selector: 'app-open-invitations',
  imports: [DatePipe, UiAlert, UiButton, UiStatus],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section
      aria-labelledby="invitations-heading"
      class="overflow-hidden rounded-lg border border-subtle bg-surface"
    >
      <h2
        #heading
        id="invitations-heading"
        tabindex="-1"
        class="px-8 pt-6 pb-2 font-display text-xl font-extrabold outline-none"
        i18n
      >
        Open invitations
      </h2>
      <!-- In the page from the start, also while empty: what appears in it is read out. -->
      <div role="status">
        @if (notice(); as notice) {
          <p class="px-8 text-sm">{{ notice }}</p>
        }
      </div>
      @if (failure(); as message) {
        <div class="flex flex-col items-start gap-3 px-8 py-2">
          <ui-alert class="block self-stretch">{{ message }}</ui-alert>
          @if (!invitations()) {
            <!-- Stays while it retries, so focus is not lost with it. -->
            <button
              uiButton="secondary"
              size="small"
              type="button"
              [attr.aria-disabled]="loading() || null"
              (click)="retry()"
              i18n
            >
              Try again
            </button>
          }
        </div>
      }
      @if (invitations(); as invitations) {
        @if (invitations.length === 0) {
          <p class="px-8 pt-4 pb-7 text-muted" i18n>No open invitations.</p>
        } @else {
          <!--
            On wide screens the rows share the list's columns, sized to their widest content, so
            they line up whatever the language or text size; narrow screens stack them.
          -->
          <ul class="lg:grid lg:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
            @for (invitation of invitations; track invitation.id) {
              <li
                class="grid gap-x-6 gap-y-2 border-t border-subtle px-8 py-4 lg:col-span-4 lg:grid-cols-subgrid lg:items-center"
              >
                <span class="min-w-0 font-semibold break-all">{{ invitation.email }}</span>
                <span class="text-sm">{{ role(invitation.role) }}</span>
                <span class="text-sm">
                  @if (invitation.declinedAt) {
                    <!-- Kept for a week, so whoever invited sees what became of it (#251). -->
                    <ui-status tone="quiet" i18n
                      >Declined on {{ invitation.declinedAt | date: 'mediumDate' }}</ui-status
                    >
                  } @else if (expired(invitation)) {
                    <ui-status tone="danger" i18n
                      >Expired on {{ invitation.expiresAt | date: 'mediumDate' }}</ui-status
                    >
                  } @else {
                    <span class="text-muted" i18n
                      >Valid until {{ invitation.expiresAt | date: 'mediumDate' }}</span
                    >
                  }
                </span>
                <span class="flex flex-wrap gap-2 lg:justify-end">
                  @if (!invitation.declinedAt) {
                    <button
                      uiButton="secondary"
                      size="small"
                      type="button"
                      [attr.aria-disabled]="busy() || null"
                      [attr.aria-label]="resendLabel(invitation)"
                      (click)="resend(invitation)"
                    >
                      @if (expired(invitation)) {
                        <ng-container i18n>Renew</ng-container>
                      } @else {
                        <ng-container i18n>Send again</ng-container>
                      }
                    </button>
                    <button
                      uiButton="danger-text"
                      size="small"
                      type="button"
                      [attr.aria-disabled]="busy() || null"
                      [attr.aria-label]="withdrawLabel(invitation)"
                      (click)="withdraw(invitation)"
                      i18n
                    >
                      Withdraw
                    </button>
                  }
                </span>
              </li>
            }
          </ul>
        }
      } @else if (!failure()) {
        <p class="px-8 pt-4 pb-7 text-muted" i18n>Loading invitations…</p>
      }
    </section>
  `,
})
export class OpenInvitations {
  private readonly api = inject(InvitationsService);
  private readonly dialogs = inject(UiDialogs);
  private readonly session = inject(Session);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');

  protected readonly invitations = signal<OpenInvitation[] | null>(null);
  protected readonly failure = signal<string | null>(null);
  /** What the last action did, read out to screen readers. */
  protected readonly notice = signal('');
  /** While sending again, withdrawing or asking about it, so no second action starts. */
  protected readonly busy = signal(false);
  protected readonly loading = signal(false);
  // When the list was loaded: an invitation counts as expired from the moment it is shown so.
  private loadedAt = Date.now();
  // Counts loads, so an older answer that arrives late does not replace a newer list.
  private loads = 0;

  protected readonly role = roleLabel;

  constructor() {
    void this.load();
  }

  /** Loads the list again, e.g. after an invitation was sent from the page. */
  async load(): Promise<void> {
    const load = ++this.loads;
    this.loading.set(true);
    try {
      const invitations = await firstValueFrom(this.api.listInvitations());
      if (this.outdated(load)) {
        return;
      }
      this.loadedAt = Date.now();
      this.invitations.set(invitations);
      this.failure.set(null);
    } catch (error) {
      if (!this.outdated(load)) {
        this.failure.set(await this.messageFor(apiFailure(error)));
      }
    } finally {
      if (!this.outdated(load)) {
        this.loading.set(false);
      }
    }
  }

  protected async retry(): Promise<void> {
    if (!this.loading()) {
      await this.load();
    }
  }

  protected expired(invitation: OpenInvitation): boolean {
    return Date.parse(invitation.expiresAt) <= this.loadedAt;
  }

  /** Starts with the visible label, so voice control finds the button by what it shows. */
  protected resendLabel(invitation: OpenInvitation): string {
    return this.expired(invitation)
      ? $localize`Renew the invitation for ${invitation.email}:email:`
      : $localize`Send again: invitation to ${invitation.email}:email:`;
  }

  protected withdrawLabel(invitation: OpenInvitation): string {
    return $localize`Withdraw the invitation for ${invitation.email}:email:`;
  }

  /** Sends a new link, valid for 7 days again; the old one stops working. */
  protected async resend(invitation: OpenInvitation): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    await this.run(
      invitation,
      this.api.resendInvitation(invitation.id),
      $localize`We have sent the invitation to ${invitation.email}:email: again.`,
    );
  }

  /** Asks first: the link stops working, and the address needs a new invitation to join. */
  protected async withdraw(invitation: OpenInvitation): Promise<void> {
    if (this.busy()) {
      return;
    }
    // Busy from asking to the end, so no other action starts in between.
    this.busy.set(true);
    const confirmed = await this.dialogs.confirm({
      title: $localize`Withdraw the invitation for ${invitation.email}:email:?`,
      text: $localize`The link stops working. To join later, ${invitation.email}:email: needs a new invitation.`,
      action: $localize`Withdraw`,
    });
    if (!confirmed || this.destroyRef.destroyed) {
      this.busy.set(false);
      return;
    }
    await this.run(
      invitation,
      this.api.revokeInvitation(invitation.id),
      $localize`The invitation for ${invitation.email}:email: was withdrawn.`,
    );
  }

  /** Sends the request, then shows the list as it is now. Expects `busy` to be set. */
  private async run(invitation: OpenInvitation, request: Observable<unknown>, done: string) {
    this.failure.set(null);
    this.notice.set('');
    let failed: string | null = null;
    try {
      await firstValueFrom(request);
    } catch (error) {
      failed = await this.messageFor(apiFailure(error));
    }
    if (this.destroyRef.destroyed) {
      return;
    }
    if (!failed) {
      this.notice.set(done);
    }
    await this.load();
    // After loading, which clears what its own failure showed.
    if (failed) {
      this.failure.set(failed);
    }
    this.busy.set(false);
    // Its row went with the focused button, or stays without it, declined meanwhile: the section
    // takes focus instead of the page. A row that stays open keeps focus on its button, to try
    // again. A page left meanwhile ignored the new list, so its row is still there and nothing is
    // focused.
    const row = this.invitations()?.find((shown) => shown.id === invitation.id);
    if (!row || row.declinedAt) {
      afterNextRender(() => this.heading()?.nativeElement.focus(), { injector: this.injector });
    }
  }

  private async messageFor(failure: ApiFailure): Promise<string> {
    if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden) {
      // No longer allowed to manage members, e.g. after a change of role: a fresh token tells the
      // page, which then hides this section.
      await this.session.refresh();
      return $localize`You may no longer manage the invitations of this organization.`;
    }
    // Answered, withdrawn or renewed by someone else meanwhile: the list shows how it is now.
    if (failure.kind === 'rejected' && failure.status === HttpStatusCode.NotFound) {
      return $localize`This invitation was answered or withdrawn meanwhile.`;
    }
    return apiFailureMessage(failure);
  }

  private outdated(load: number): boolean {
    return this.destroyRef.destroyed || load !== this.loads;
  }
}
