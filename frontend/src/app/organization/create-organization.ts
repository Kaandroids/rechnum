import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { form, FormField, maxLength, required, submit } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { UserOrganization } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { AuthLayout } from '../auth/auth-layout';
import { fieldError } from '../auth/field-error';
import { Session } from '../auth/session';
import { UiAlert, UiButton, UiFormField, UiHeading, UiInput, UiLink, UiMarker } from '../ui';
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

  private readonly model = signal({ name: '' });
  protected readonly organizationForm = form(this.model, (path) => {
    required(path.name, { message: $localize`Enter the name of the organization.` });
    // The backend's maximum.
    maxLength(path.name, 200, { message: $localize`This name is too long.` });
  });
  protected readonly nameError = computed(() => fieldError(this.organizationForm.name()));

  protected readonly failure = signal<string | null>(null);

  // Kept when selecting it fails, so trying again does not create a second organization.
  private created: UserOrganization | null = null;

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
      this.created ??= await this.organizations.create(this.model().name.trim());
      await this.organizations.select(this.created);
      await this.router.navigateByUrl('/');
    } catch (error) {
      this.failure.set(apiFailureMessage(apiFailure(error)));
    }
  }
}
