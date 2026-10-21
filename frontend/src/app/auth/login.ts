import { HttpStatusCode } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FieldState, form, FormField, required, submit } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { UiAlert, UiButton, UiFormField, UiInput } from '../ui';
import { apiFailure, apiFailureMessage } from './api-failure';
import { AuthLayout } from './auth-layout';
import { Session } from './session';

@Component({
  selector: 'app-login',
  imports: [AuthLayout, FormField, RouterLink, UiAlert, UiButton, UiFormField, UiInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-auth-layout>
      <form class="flex flex-col gap-6" novalidate (submit)="onSubmit($event)">
        <div class="flex flex-col gap-3">
          <h1 class="font-display text-4xl leading-tight font-bold tracking-tight" i18n>
            Check invoices
            <span class="rounded-sm bg-marker px-1">without the hassle.</span>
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
          <a
            uiFieldAction
            routerLink="/forgot-password"
            class="text-sm font-semibold text-accent hover:text-accent-strong"
            i18n
            >Forgot it?</a
          >
          <input
            uiInput
            type="password"
            autocomplete="current-password"
            [formField]="loginForm.password"
          />
        </ui-form-field>
        <button uiButton type="submit" [disabled]="loginForm().submitting()" i18n>Sign in</button>
        <p class="text-sm text-muted" i18n>
          New here?
          <a routerLink="/sign-up" class="font-semibold text-accent hover:text-accent-strong"
            >Create an account</a
          >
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

  protected readonly emailError = computed(() => firstError(this.loginForm.email()));
  protected readonly passwordError = computed(() => firstError(this.loginForm.password()));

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

function firstError(field: FieldState<string>): string | null {
  return field.touched() ? (field.errors()[0]?.message ?? null) : null;
}

// Only paths inside the app: "//host" or "https://host" would make the login page an open redirect.
function safeReturnUrl(url: string | undefined): string {
  return url?.startsWith('/') && !url.startsWith('//') ? url : '/';
}
