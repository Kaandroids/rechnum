import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { form, FormField, submit } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { AuthService } from '../api';
import { UiAlert, UiButton, UiFormField, UiHeading, UiInput, UiLink, UiMarker } from '../ui';
import { AuthLayout } from './auth-layout';
import { EmailLinkRequest } from './email-link-request';
import { emailRules } from './email-rules';
import { spreadsheetSafe } from './spreadsheet-safe';
import { fieldError } from './field-error';
import { InboxNotice } from './inbox-notice';

/**
 * Email-first sign-up (ADR 0008): the password is chosen on the page the emailed link opens. The
 * API answers the same for new and existing emails, so this page cannot tell them apart either.
 */
@Component({
  selector: 'app-sign-up',
  imports: [
    AuthLayout,
    FormField,
    InboxNotice,
    RouterLink,
    UiAlert,
    UiButton,
    UiFormField,
    UiHeading,
    UiInput,
    UiLink,
    UiMarker,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-auth-layout>
      @if (request.sentTo(); as address) {
        <app-inbox-notice [request]="request">
          <span i18n
            >We have sent a link to <strong class="text-ink">{{ address }}</strong
            >. Open it within 24 hours to choose your password.</span
          >
        </app-inbox-notice>
      } @else {
        <form class="flex flex-col gap-6" novalidate (submit)="onSubmit($event)">
          <div class="flex flex-col gap-3">
            <h1 uiHeading i18n>Start in <mark uiMarker>two minutes.</mark></h1>
            <p class="text-muted" i18n>
              Enter your email. We will send you a link to choose your password.
            </p>
          </div>
          @if (request.failure(); as message) {
            <ui-alert>{{ message }}</ui-alert>
          }
          <ui-form-field label="Email" i18n-label [error]="emailError()">
            <input uiInput type="email" autocomplete="email" [formField]="signUpForm.email" />
          </ui-form-field>
          <button uiButton type="submit" [disabled]="signUpForm().submitting()" i18n>
            Continue
          </button>
          <p class="text-sm text-muted" i18n>
            Already have an account?
            <a routerLink="/login" uiLink>Sign in</a>
          </p>
        </form>
      }
    </app-auth-layout>
  `,
})
export class SignUp {
  private readonly auth = inject(AuthService);

  protected readonly request = new EmailLinkRequest((email) => this.auth.register({ email }));

  private readonly model = signal({ email: '' });
  protected readonly signUpForm = form(this.model, (path) => {
    emailRules(path.email);
    // The address is stored, and goes into the audit log (#245).
    spreadsheetSafe(path.email);
  });
  protected readonly emailError = computed(() => fieldError(this.signUpForm.email()));

  protected async onSubmit(event: Event) {
    event.preventDefault();
    await submit(this.signUpForm, async () => {
      await this.request.send(this.model().email);
      return undefined;
    });
  }
}
