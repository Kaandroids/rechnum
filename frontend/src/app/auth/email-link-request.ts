import { signal } from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';
import { apiFailure, apiFailureMessage } from './api-failure';

/**
 * State of a page that emails the user a link (sign-up, password reset): sending, the address it
 * went to, sending again, and what went wrong.
 */
export class EmailLinkRequest {
  readonly sentTo = signal<string | null>(null);
  readonly resent = signal(false);
  readonly sending = signal(false);
  readonly failure = signal<string | null>(null);

  constructor(private readonly sendLink: (email: string) => Observable<unknown>) {}

  async send(email: string): Promise<void> {
    if (await this.request(email)) {
      this.sentTo.set(email);
    }
  }

  async resend(): Promise<void> {
    const email = this.sentTo();
    if (email) {
      this.resent.set(false);
      this.resent.set(await this.request(email));
    }
  }

  /** Back to the form, e.g. to fix a mistyped address. */
  reset(): void {
    this.sentTo.set(null);
    this.resent.set(false);
    this.failure.set(null);
  }

  private async request(email: string): Promise<boolean> {
    this.sending.set(true);
    this.failure.set(null);
    try {
      await firstValueFrom(this.sendLink(email));
      return true;
    } catch (error) {
      this.failure.set(apiFailureMessage(apiFailure(error)));
      return false;
    } finally {
      this.sending.set(false);
    }
  }
}
