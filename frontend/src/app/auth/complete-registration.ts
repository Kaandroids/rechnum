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

/** Opened from the emailed link (ADR 0008): the account is created when the password is chosen. */
@Component({
  selector: 'app-complete-registration',
  imports: [AuthLayout, FormField, RouterLink, UiAlert, UiButton, UiFormField, UiInput, UiLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-auth-layout>
      @if (completed()) {
        <div class="flex flex-col gap-6">
          <h1 class="font-display text-4xl font-bold tracking-tight" i18n>
            Your account is <span class="rounded-sm bg-marker px-1">ready.</span>
          </h1>
          <p class="text-muted" i18n>You can now sign in with your email and password.</p>
          <a uiButton routerLink="/login" i18n>Sign in</a>
        </div>
      } @else if (linkInvalid()) {
        <div class="flex flex-col gap-6">
          <h1 class="font-display text-4xl font-bold tracking-tight" i18n>
            This link no longer works
          </h1>
          <!-- A completion whose answer got lost also ends here, so the text covers that case too. -->
          <p class="text-muted" i18n>
            A link is valid for 24 hours and works only once. If you have just chosen your password
            with it, your account is ready and you can sign in. Otherwise sign up again.
          </p>
          <div class="flex flex-wrap gap-3">
            <a uiButton routerLink="/sign-up" i18n>Sign up again</a>
            <a uiButton="secondary" routerLink="/login" i18n>Sign in</a>
          </div>
        </div>
      } @else {
        <form class="flex flex-col gap-6" novalidate (submit)="onSubmit($event)">
          <div class="flex flex-col gap-3">
            <h1 class="font-display text-4xl font-bold tracking-tight" i18n>
              Choose your password
            </h1>
            <p class="text-muted" i18n>
              Use at least 12 characters. A short sentence is easy to remember and hard to guess.
            </p>
          </div>
          @if (failure(); as message) {
            <ui-alert>{{ message }}</ui-alert>
          }
          <ui-form-field label="Password" i18n-label [error]="passwordError()">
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
            Create account
          </button>
        </form>
      }
    </app-auth-layout>
  `,
})
export class CompleteRegistration {
  private readonly auth = inject(AuthService);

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
      await this.complete();
      return undefined;
    });
  }

  private async complete() {
    this.failure.set(null);
    try {
      await firstValueFrom(
        this.auth.completeRegistration({
          token: this.token() ?? '',
          password: this.model().password,
        }),
      );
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
