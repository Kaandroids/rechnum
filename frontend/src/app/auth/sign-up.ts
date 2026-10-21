import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { email, form, FormField, maxLength, required, submit } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../api';
import { UiAlert, UiButton, UiFormField, UiInput } from '../ui';
import { apiFailure, apiFailureMessage } from './api-failure';
import { AuthLayout } from './auth-layout';

/**
 * Email-first sign-up (ADR 0008): the password is chosen on the page the emailed link opens. The
 * API answers the same for new and existing emails, so this page cannot tell them apart either.
 */
@Component({
  selector: 'app-sign-up',
  imports: [AuthLayout, FormField, RouterLink, UiAlert, UiButton, UiFormField, UiInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-auth-layout>
      @if (sentTo(); as address) {
        <div class="flex flex-col gap-6">
          <h1 class="font-display text-4xl font-bold tracking-tight" i18n>Check your inbox</h1>
          <p class="text-muted" i18n>
            We have sent a link to <strong class="text-ink">{{ address }}</strong
            >. Open it within 24 hours to choose your password.
          </p>
          @if (resent()) {
            <ui-alert tone="info" i18n>We have sent you a new link.</ui-alert>
          }
          @if (failure(); as message) {
            <ui-alert>{{ message }}</ui-alert>
          }
          <p class="text-sm text-muted" i18n>No email? Check your spam folder or send it again.</p>
          <div class="flex flex-wrap gap-3">
            <button
              uiButton="secondary"
              type="button"
              [disabled]="sending()"
              (click)="resend()"
              i18n
            >
              Send again
            </button>
            <button uiButton="text" type="button" (click)="changeEmail()" i18n>
              Use a different email
            </button>
          </div>
        </div>
      } @else {
        <form class="flex flex-col gap-6" novalidate (submit)="onSubmit($event)">
          <div class="flex flex-col gap-3">
            <h1 class="font-display text-4xl leading-tight font-bold tracking-tight" i18n>
              Start in
              <span class="rounded-sm bg-marker px-1">two minutes.</span>
            </h1>
            <p class="text-muted" i18n>
              Enter your email. We will send you a link to choose your password.
            </p>
          </div>
          @if (failure(); as message) {
            <ui-alert>{{ message }}</ui-alert>
          }
          <ui-form-field label="Email" i18n-label [error]="emailError()">
            <input uiInput type="email" autocomplete="email" [formField]="signUpForm.email" />
          </ui-form-field>
          <button uiButton type="submit" [disabled]="sending()" i18n>Continue</button>
          <p class="text-sm text-muted" i18n>
            Already have an account?
            <a routerLink="/login" class="font-semibold text-accent hover:text-accent-strong"
              >Sign in</a
            >
          </p>
        </form>
      }
    </app-auth-layout>
  `,
})
export class SignUp {
  private readonly auth = inject(AuthService);

  private readonly model = signal({ email: '' });
  protected readonly signUpForm = form(this.model, (path) => {
    required(path.email, { message: $localize`Enter your email address.` });
    email(path.email, { message: $localize`Enter a valid email address.` });
    maxLength(path.email, 254, { message: $localize`This email address is too long.` });
  });

  protected readonly emailError = computed(() => {
    const field = this.signUpForm.email();
    return field.touched() ? (field.errors()[0]?.message ?? null) : null;
  });

  protected readonly sentTo = signal<string | null>(null);
  protected readonly resent = signal(false);
  protected readonly sending = signal(false);
  protected readonly failure = signal<string | null>(null);

  protected async onSubmit(event: Event) {
    event.preventDefault();
    await submit(this.signUpForm, async () => {
      if (await this.send()) {
        this.sentTo.set(this.model().email);
      }
      return undefined;
    });
  }

  protected async resend() {
    this.resent.set(false);
    this.resent.set(await this.send());
  }

  protected changeEmail() {
    this.sentTo.set(null);
    this.resent.set(false);
    this.failure.set(null);
  }

  private async send(): Promise<boolean> {
    this.sending.set(true);
    this.failure.set(null);
    try {
      await firstValueFrom(this.auth.register({ email: this.model().email }));
      return true;
    } catch (error) {
      this.failure.set(apiFailureMessage(apiFailure(error)));
      return false;
    } finally {
      this.sending.set(false);
    }
  }
}
