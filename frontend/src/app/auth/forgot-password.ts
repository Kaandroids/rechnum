import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { form, FormField, submit } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { AuthService } from '../api';
import { UiAlert, UiButton, UiFormField, UiHeading, UiInput, UiLink } from '../ui';
import { AuthLayout } from './auth-layout';
import { EmailLinkRequest } from './email-link-request';
import { emailRules } from './email-rules';
import { fieldError } from './field-error';
import { InboxNotice } from './inbox-notice';

/**
 * Requests a password reset link. The API answers the same whether the email has an account or
 * not, so the page only says that a link is on its way if there is one.
 */
@Component({
  selector: 'app-forgot-password',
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
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-auth-layout>
      @if (request.sentTo(); as address) {
        <app-inbox-notice [request]="request">
          <span i18n
            >If <strong class="text-ink">{{ address }}</strong> has an account, we have sent a link
            to it. Open it within 30 minutes to choose a new password.</span
          >
        </app-inbox-notice>
      } @else {
        <form class="flex flex-col gap-6" novalidate (submit)="onSubmit($event)">
          <div class="flex flex-col gap-3">
            <h1 uiHeading i18n>Forgot your password?</h1>
            <p class="text-muted" i18n>
              Enter your email. We will send you a link to choose a new password.
            </p>
          </div>
          @if (request.failure(); as message) {
            <ui-alert>{{ message }}</ui-alert>
          }
          <ui-form-field label="Email" i18n-label [error]="emailError()">
            <input uiInput type="email" autocomplete="email" [formField]="requestForm.email" />
          </ui-form-field>
          <button uiButton type="submit" [disabled]="requestForm().submitting()" i18n>
            Send link
          </button>
          <p class="text-sm text-muted" i18n>
            Remembered it?
            <a routerLink="/login" uiLink>Sign in</a>
          </p>
        </form>
      }
    </app-auth-layout>
  `,
})
export class ForgotPassword {
  private readonly auth = inject(AuthService);

  protected readonly request = new EmailLinkRequest((email) => this.auth.requestReset({ email }));

  private readonly model = signal({ email: '' });
  protected readonly requestForm = form(this.model, (path) => emailRules(path.email));
  protected readonly emailError = computed(() => fieldError(this.requestForm.email()));

  protected async onSubmit(event: Event) {
    event.preventDefault();
    await submit(this.requestForm, async () => {
      await this.request.send(this.model().email);
      return undefined;
    });
  }
}
