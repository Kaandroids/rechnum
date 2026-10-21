import { HttpStatusCode } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { form, FormField, maxLength, minLength, required, submit } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../api';
import { UiAlert, UiButton, UiFormField, UiInput, UiLink } from '../ui';
import { apiFailure, apiFailureMessage } from './api-failure';
import { AuthLayout } from './auth-layout';
import { fieldError } from './field-error';
import { Session } from './session';

/** Opened from the emailed reset link: sets a new password and signs out every device. */
@Component({
  selector: 'app-reset-password',
  imports: [AuthLayout, FormField, RouterLink, UiAlert, UiButton, UiFormField, UiInput, UiLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-auth-layout>
      @if (completed()) {
        <div class="flex flex-col gap-6">
          <h1 class="font-display text-4xl font-bold tracking-tight" i18n>
            Your password is <span class="rounded-sm bg-marker px-1">changed.</span>
          </h1>
          <p class="text-muted" i18n>
            For your security, we have signed you out on all devices. Sign in with your new
            password.
          </p>
          <a uiButton routerLink="/login" i18n>Sign in</a>
        </div>
      } @else if (linkInvalid()) {
        <div class="flex flex-col gap-6">
          <h1 class="font-display text-4xl font-bold tracking-tight" i18n>
            This link no longer works
          </h1>
          <!-- A reset whose answer got lost also ends here, so the text covers that case too. -->
          <p class="text-muted" i18n>
            A reset link is valid for 30 minutes and works only once. If you have just set a new
            password with it, sign in with that password. Otherwise request a new link.
          </p>
          <div class="flex flex-wrap gap-3">
            <a uiButton routerLink="/forgot-password" i18n>Request a new link</a>
            <a uiButton="secondary" routerLink="/login" i18n>Sign in</a>
          </div>
        </div>
      } @else {
        <form class="flex flex-col gap-6" novalidate (submit)="onSubmit($event)">
          <div class="flex flex-col gap-3">
            <h1 class="font-display text-4xl font-bold tracking-tight" i18n>
              Choose a new password
            </h1>
            <p class="text-muted" i18n>
              Use at least 12 characters. A short sentence is easy to remember and hard to guess.
            </p>
          </div>
          @if (failure(); as message) {
            <ui-alert>{{ message }}</ui-alert>
          }
          <ui-form-field label="New password" i18n-label [error]="passwordError()">
            <button
              uiFieldAction
              type="button"
              uiLink
              class="text-sm"
              [attr.aria-pressed]="passwordVisible()"
              (click)="passwordVisible.set(!passwordVisible())"
              i18n
            >
              Show password
            </button>
            <input
              uiInput
              [type]="passwordVisible() ? 'text' : 'password'"
              autocomplete="new-password"
              [formField]="passwordForm.password"
            />
          </ui-form-field>
          <button uiButton type="submit" [disabled]="passwordForm().submitting()" i18n>
            Save password
          </button>
        </form>
      }
    </app-auth-layout>
  `,
})
export class ResetPassword {
  private readonly auth = inject(AuthService);
  private readonly session = inject(Session);

  /** From the `token` query parameter of the emailed link. */
  readonly token = input<string>();

  // Password rules follow NIST SP 800-63B (ADR 0006): length only, no composition rules.
  private readonly model = signal({ password: '' });
  protected readonly passwordForm = form(this.model, (path) => {
    required(path.password, { message: $localize`Choose a password.` });
    minLength(path.password, 12, { message: $localize`Use at least 12 characters.` });
    maxLength(path.password, 128, { message: $localize`Use at most 128 characters.` });
  });

  protected readonly passwordError = computed(() => fieldError(this.passwordForm.password()));

  protected readonly passwordVisible = signal(false);
  protected readonly completed = signal(false);
  protected readonly failure = signal<string | null>(null);
  private readonly rejected = signal(false);
  protected readonly linkInvalid = computed(() => !this.token() || this.rejected());

  protected async onSubmit(event: Event) {
    event.preventDefault();
    await submit(this.passwordForm, async () => {
      await this.reset();
      return undefined;
    });
  }

  private async reset() {
    this.failure.set(null);
    try {
      await firstValueFrom(
        this.auth.resetPassword({ token: this.token() ?? '', password: this.model().password }),
      );
      await this.session.endAfterPasswordReset();
      this.completed.set(true);
    } catch (error) {
      const failure = apiFailure(error);
      // The password is validated above, so a rejection means the token: unknown, used or expired.
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.BadRequest) {
        this.rejected.set(true);
      } else {
        this.failure.set(apiFailureMessage(failure));
      }
    }
  }
}
