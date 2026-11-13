import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AccountResponse, AccountService } from '../api';
import { Session } from './session';

/**
 * The signed-in user's own account, as the header shows it. Loaded when a session starts and
 * forgotten when it ends; without it the header shows "Account" and the pages still work.
 */
@Injectable({ providedIn: 'root' })
export class Account {
  private readonly api = inject(AccountService);
  private readonly session = inject(Session);

  private readonly account = signal<AccountResponse | null>(null);
  readonly current = this.account.asReadonly();
  // Counts session changes, so an answer that arrives after a sign-out is dropped: the next user
  // of the browser must not see the previous one's email address.
  private generation = 0;

  constructor() {
    effect(() => {
      const authenticated = this.session.authenticated();
      const generation = ++this.generation;
      this.account.set(null);
      if (authenticated) {
        untracked(() => this.load(generation));
      }
    });
  }

  private async load(generation: number): Promise<void> {
    try {
      const account = await firstValueFrom(this.api.currentAccount());
      if (generation === this.generation) {
        this.account.set(account);
      }
    } catch {
      // The header falls back to "Account"; the next session tries again.
    }
  }
}
