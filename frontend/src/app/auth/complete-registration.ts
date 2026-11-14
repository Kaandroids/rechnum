import { HttpStatusCode } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { form, FormField, submit } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../api';
import {
  UiAlert,
  UiButton,
  UiFormField,
  UiHeading,
  UiInput,
  UiMarker,
  UiPasswordInput,
} from '../ui';
import { apiFailure, apiFailureMessage } from './api-failure';
import { AuthLayout } from './auth-layout';
import { fieldError } from './field-error';
import { nameRules } from './name-rules';
import { newPasswordRules } from './password-rules';

/** Opened from the emailed link (ADR 0008): the account is created when the password is chosen. */
@Component({
  selector: 'app-complete-registration',
  imports: [
    AuthLayout,
    FormField,
    RouterLink,
    UiAlert,
    UiButton,
    UiFormField,
    UiHeading,
    UiInput,
    UiMarker,
    UiPasswordInput,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-auth-layout>
      @if (completed()) {
        <div class="flex flex-col gap-6">
          <h1 uiHeading i18n>Your account is <mark uiMarker>ready.</mark></h1>
          <p class="text-muted" i18n>You can now sign in with your email and password.</p>
          <a uiButton routerLink="/login" i18n>Sign in</a>
        </div>
      } @else if (linkInvalid()) {
        <div class="flex flex-col gap-6">
          <h1 uiHeading i18n>This link no longer works</h1>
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
            <h1 uiHeading i18n>Set up your account</h1>
            <p class="text-muted" i18n>Your name is how your team sees you in rechnum.</p>
          </div>
          @if (failure(); as message) {
            <ui-alert>{{ message }}</ui-alert>
          }
          <div class="grid items-start gap-4 sm:grid-cols-2">
            <ui-form-field label="First name" i18n-label [error]="firstNameError()">
              <input uiInput autocomplete="given-name" [formField]="accountForm.firstName" />
            </ui-form-field>
            <ui-form-field label="Last name" i18n-label [error]="lastNameError()">
              <input uiInput autocomplete="family-name" [formField]="accountForm.lastName" />
            </ui-form-field>
          </div>
          <ui-form-field
            label="Password"
            i18n-label
            hint="Use at least 12 characters. A short sentence is easy to remember and hard to guess."
            i18n-hint
            [error]="passwordError()"
          >
            <ui-password-input>
              <input uiInput autocomplete="new-password" [formField]="accountForm.password" />
            </ui-password-input>
          </ui-form-field>
          <button uiButton type="submit" [disabled]="accountForm().submitting()" i18n>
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

  private readonly model = signal({ firstName: '', lastName: '', password: '' });
  protected readonly accountForm = form(this.model, (path) => {
    nameRules(path.firstName, $localize`Enter your first name.`);
    nameRules(path.lastName, $localize`Enter your last name.`);
    newPasswordRules(path.password);
  });

  protected readonly firstNameError = computed(() => fieldError(this.accountForm.firstName()));
  protected readonly lastNameError = computed(() => fieldError(this.accountForm.lastName()));
  protected readonly passwordError = computed(() => fieldError(this.accountForm.password()));

  protected readonly completed = signal(false);
  protected readonly failure = signal<string | null>(null);
  private readonly rejected = signal(false);
  protected readonly linkInvalid = computed(() => !this.token() || this.rejected());

  protected async onSubmit(event: Event) {
    event.preventDefault();
    await submit(this.accountForm, async () => {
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
          firstName: this.model().firstName.trim(),
          lastName: this.model().lastName.trim(),
        }),
      );
      this.completed.set(true);
    } catch (error) {
      const failure = apiFailure(error);
      // Name and password are validated above, so a rejection means the token: unknown, used or
      // expired.
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.BadRequest) {
        this.rejected.set(true);
      } else {
        this.failure.set(apiFailureMessage(failure));
      }
    }
  }
}
