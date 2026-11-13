import { effect, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AccountResponse, AccountService } from '../api';
import { Session } from './session';

/** The signed-in user's own account, as the header shows it. */
@Injectable({ providedIn: 'root' })
export class Account {
  private readonly api = inject(AccountService);
  private readonly session = inject(Session);

  private readonly account = signal<AccountResponse | null>(null);
  readonly current = this.account.asReadonly();

  constructor() {
    // The next user of the browser does not see the previous one's email address.
    effect(() => {
      if (!this.session.authenticated()) {
        this.account.set(null);
      }
    });
  }

  async load(): Promise<void> {
    this.account.set(await firstValueFrom(this.api.currentAccount()));
  }
}
