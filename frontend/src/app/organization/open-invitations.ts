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
import { firstValueFrom } from 'rxjs';
import { InvitationsService, OpenInvitation } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { UiAlert, UiButton, UiDialogs, UiStatus } from '../ui';
import { roleLabel } from './roles';

/**
 * The invitations not answered yet (#181), for members who manage members: who was invited with
 * which role and until when, to send again, renew once expired, or withdraw.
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
      <!-- There from the start, so what changes is read out. -->
      <p role="status" class="px-8 text-sm empty:hidden">{{ notice() }}</p>
      @if (failure(); as message) {
        <ui-alert class="mx-8 my-2 block">{{ message }}</ui-alert>
      }
      @if (invitations(); as invitations) {
        @if (invitations.length === 0) {
          <p class="px-8 pt-4 pb-7 text-muted" i18n>No open invitations.</p>
        } @else {
          <ul>
            @for (invitation of invitations; track invitation.id) {
              <!-- Columns line up across rows on wide screens; narrow ones stack them. -->
              <li
                class="grid gap-x-6 gap-y-2 border-t border-subtle px-8 py-4 lg:grid-cols-[minmax(0,1fr)_8rem_13rem_15rem] lg:items-center"
              >
                <span class="min-w-0 font-semibold break-all">{{ invitation.email }}</span>
                <span class="text-sm">{{ role(invitation.role) }}</span>
                <span class="text-sm">
                  @if (expired(invitation)) {
                    <ui-status tone="danger" i18n
                      >Expired on {{ invitation.expiresAt | date: 'mediumDate' }}</ui-status
                    >
                  } @else {
                    <span class="text-muted" i18n
                      >Valid until {{ invitation.expiresAt | date: 'mediumDate' }}</span
                    >
                  }
                </span>
                <span class="flex gap-2 lg:justify-end">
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
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');

  protected readonly invitations = signal<OpenInvitation[] | null>(null);
  protected readonly failure = signal<string | null>(null);
  /** What the last action did, read out to screen readers. */
  protected readonly notice = signal('');
  /** While sending, withdrawing or loading, so nothing is sent twice. */
  protected readonly busy = signal(false);
  // When the list was loaded: an invitation counts as expired from the moment it is shown so.
  private loadedAt = Date.now();

  protected readonly role = roleLabel;

  constructor() {
    void this.load();
  }

  /** Loads the list again, e.g. after an invitation was sent from the page. */
  async load(): Promise<void> {
    try {
      const invitations = await firstValueFrom(this.api.listInvitations());
      if (this.destroyRef.destroyed) {
        return;
      }
      this.loadedAt = Date.now();
      this.invitations.set(invitations);
      this.failure.set(null);
    } catch (error) {
      if (!this.destroyRef.destroyed) {
        this.failure.set(apiFailureMessage(apiFailure(error)));
      }
    }
  }

  protected expired(invitation: OpenInvitation): boolean {
    return Date.parse(invitation.expiresAt) <= this.loadedAt;
  }

  protected resendLabel(invitation: OpenInvitation): string {
    return this.expired(invitation)
      ? $localize`Renew the invitation for ${invitation.email}:email:`
      : $localize`Send the invitation to ${invitation.email}:email: again`;
  }

  protected withdrawLabel(invitation: OpenInvitation): string {
    return $localize`Withdraw the invitation for ${invitation.email}:email:`;
  }

  /** Sends a new link, valid for 7 days again; the old one stops working. */
  protected async resend(invitation: OpenInvitation): Promise<void> {
    await this.act(
      () => this.api.resendInvitation(invitation.id),
      $localize`We have sent the invitation to ${invitation.email}:email: again.`,
    );
  }

  /** Asks first: the link stops working, and the address needs a new invitation to join. */
  protected async withdraw(invitation: OpenInvitation): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    const confirmed = await this.dialogs.confirm({
      title: $localize`Withdraw the invitation for ${invitation.email}:email:?`,
      text: $localize`The link stops working. To join later, ${invitation.email}:email: needs a new invitation.`,
      action: $localize`Withdraw`,
    });
    this.busy.set(false);
    if (confirmed && !this.destroyRef.destroyed) {
      await this.act(
        () => this.api.revokeInvitation(invitation.id),
        $localize`The invitation for ${invitation.email}:email: was withdrawn.`,
      );
      // Its row and the focused button are gone: the section takes focus instead of the page.
      afterNextRender(() => this.heading()?.nativeElement.focus(), { injector: this.injector });
    }
  }

  private async act(
    request: () => ReturnType<InvitationsService['revokeInvitation']>,
    done: string,
  ) {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.failure.set(null);
    this.notice.set('');
    let failed: string | null = null;
    try {
      await firstValueFrom(request());
      if (this.destroyRef.destroyed) {
        return;
      }
      this.notice.set(done);
    } catch (error) {
      if (this.destroyRef.destroyed) {
        return;
      }
      const failure = apiFailure(error);
      // Answered, withdrawn or renewed by someone else meanwhile: the list shows how it is now.
      failed =
        failure.kind === 'rejected' && failure.status === HttpStatusCode.NotFound
          ? $localize`This invitation was answered or withdrawn meanwhile.`
          : apiFailureMessage(failure);
    }
    await this.load();
    // After loading, which clears what its own failure showed.
    if (failed) {
      this.failure.set(failed);
    }
    this.busy.set(false);
  }
}
