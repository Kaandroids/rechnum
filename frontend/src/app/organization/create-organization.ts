import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  disabled,
  form,
  FormField,
  maxLengthError,
  requiredError,
  submit,
  validate,
} from '@angular/forms/signals';
import { Router } from '@angular/router';
import { UserOrganization } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { AuthLayout } from '../auth/auth-layout';
import { fieldError } from '../auth/field-error';
import { Session } from '../auth/session';
import { UiAlert, UiButton, UiFormField, UiHeading, UiInput, UiLink, UiMarker } from '../ui';
import { spreadsheetSafe } from '../auth/spreadsheet-safe';
import { Organizations } from './organizations';

/** Where a user without an organization starts: they create one and become its owner. */
@Component({
  selector: 'app-create-organization',
  imports: [
    AuthLayout,
    FormField,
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
      <form class="flex flex-col gap-6" novalidate (submit)="onSubmit($event)">
        <div class="flex flex-col gap-3">
          <h1 uiHeading i18n>Set up your <mark uiMarker>organization.</mark></h1>
          <p class="text-muted" i18n>
            Your company or your firm. You become its owner and can invite your team afterwards.
          </p>
        </div>
        @if (failure(); as message) {
          <ui-alert>{{ message }}</ui-alert>
        }
        <ui-form-field label="Name of the organization" i18n-label [error]="nameError()">
          <input uiInput autocomplete="organization" [formField]="organizationForm.name" />
        </ui-form-field>
        <button uiButton type="submit" [disabled]="organizationForm().submitting()" i18n>
          Create organization
        </button>
        <p class="text-sm text-muted" i18n>
          Signed in with the wrong account?
          <button uiLink type="button" (click)="logout()">Sign out</button>
        </p>
      </form>
    </app-auth-layout>
  `,
})
export class CreateOrganization {
  private readonly organizations = inject(Organizations);
  private readonly session = inject(Session);
  private readonly router = inject(Router);

  // Kept when selecting it fails, so trying again does not create a second organization. Its name
  // can no longer change then.
  private readonly created = signal<UserOrganization | null>(null);

  private readonly model = signal({ name: '' });
  protected readonly organizationForm = form(this.model, (path) => {
    // The name is sent trimmed, so it is checked trimmed; the maximum is the backend's.
    validate(path.name, ({ value }) => {
      const name = value().trim();
      if (!name) {
        return requiredError({ message: $localize`Enter the name of the organization.` });
      }
      return name.length > 200
        ? maxLengthError(200, { message: $localize`This name is too long.` })
        : null;
    });
    spreadsheetSafe(path.name);
    disabled(path.name, () => this.created() !== null);
  });
  protected readonly nameError = computed(() => fieldError(this.organizationForm.name()));

  protected readonly failure = signal<string | null>(null);

  protected async onSubmit(event: Event) {
    event.preventDefault();
    await submit(this.organizationForm, async () => {
      await this.create();
      return undefined;
    });
  }

  protected async logout() {
    this.failure.set(null);
    try {
      await this.session.logout();
      await this.router.navigateByUrl('/login');
    } catch {
      this.failure.set($localize`We could not sign you out. Please try again.`);
    }
  }

  private async create() {
    this.failure.set(null);
    try {
      let created = this.created();
      if (!created) {
        created = await this.organizations.create(this.model().name.trim());
        this.created.set(created);
      }
      await this.organizations.select(created);
      await this.router.navigateByUrl('/');
    } catch (error) {
      const message = apiFailureMessage(apiFailure(error));
      this.failure.set(
        this.created()
          ? $localize`Your organization has been created, but we could not open it. ${message}:message:`
          : message,
      );
    }
  }
}
