import { HttpStatusCode } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { form, FormField, required, submit } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import {
  UiAlert,
  UiButton,
  UiFormField,
  UiHeading,
  UiInput,
  UiLink,
  UiMarker,
  UiPasswordInput,
} from '../ui';
import { apiFailure, apiFailureMessage } from './api-failure';
import { AuthLayout } from './auth-layout';
import { fieldError } from './field-error';
import { Session } from './session';

@Component({
  selector: 'app-login',
  imports: [
    AuthLayout,
    FormField,
    RouterLink,
    UiAlert,
    UiButton,
    UiFormField,
    UiHeading,
    UiInput,
    UiLink,
    UiMarker,
    UiPasswordInput,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-auth-layout>
      <form class="flex flex-col gap-6" novalidate (submit)="onSubmit($event)">
        <div class="flex flex-col gap-3">
          <h1 uiHeading i18n>
            Check invoices
            <mark uiMarker>without the hassle.</mark>
          </h1>
          <p class="text-muted" i18n>Sign in. We take care of the rest.</p>
        </div>
        @if (failure(); as message) {
          <ui-alert>{{ message }}</ui-alert>
        }
        <ui-form-field label="Email" i18n-label [error]="emailError()">
          <input uiInput type="email" autocomplete="username" [formField]="loginForm.email" />
        </ui-form-field>
        <ui-form-field label="Password" i18n-label [error]="passwordError()">
          <a uiFieldAction routerLink="/forgot-password" uiLink class="text-sm" i18n>Forgot it?</a>
          <ui-password-input>
            <input uiInput autocomplete="current-password" [formField]="loginForm.password" />
          </ui-password-input>
        </ui-form-field>
        <button uiButton type="submit" [disabled]="loginForm().submitting()" i18n>Sign in</button>
        <p class="text-sm text-muted" i18n>
          New here?
          <a routerLink="/sign-up" uiLink>Create an account</a>
        </p>
      </form>
    </app-auth-layout>
  `,
})
export class Login {
  private readonly session = inject(Session);
  private readonly router = inject(Router);

  /** Where the user wanted to go before signing in. */
  readonly returnUrl = input<string>();

  // No length rules here: they are checked when the password is chosen, not when it is used.
  private readonly model = signal({ email: '', password: '' });
  protected readonly loginForm = form(this.model, (path) => {
    required(path.email, { message: $localize`Enter your email address.` });
    required(path.password, { message: $localize`Enter your password.` });
  });

  protected readonly failure = signal<string | null>(null);

  protected readonly emailError = computed(() => fieldError(this.loginForm.email()));
  protected readonly passwordError = computed(() => fieldError(this.loginForm.password()));

  protected async onSubmit(event: Event) {
    event.preventDefault();
    await submit(this.loginForm, async () => {
      await this.login();
      return undefined;
    });
  }

  private async login() {
    this.failure.set(null);
    try {
      const { email, password } = this.model();
      await this.session.login(email, password);
      await this.router.navigateByUrl(safeReturnUrl(this.returnUrl()));
    } catch (error) {
      const failure = apiFailure(error);
      this.failure.set(
        failure.kind === 'rejected' && failure.status === HttpStatusCode.Unauthorized
          ? $localize`Email or password is wrong.`
          : apiFailureMessage(failure),
      );
    }
  }
}

// Only paths inside the app: "//host" or "https://host" would make the login page an open redirect.
function safeReturnUrl(url: string | undefined): string {
  return url?.startsWith('/') && !url.startsWith('//') ? url : '/';
}
