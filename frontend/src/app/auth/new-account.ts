import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { FieldTree, FormField, SchemaPathTree } from '@angular/forms/signals';
import { UiFormField, UiInput, UiPasswordInput } from '../ui';
import { fieldError } from './field-error';
import { nameRules } from './name-rules';
import { newPasswordRules } from './password-rules';

/** What a new account asks for, from a registration link or an invitation. */
export interface NewAccount {
  firstName: string;
  lastName: string;
  password: string;
}

export function newAccountRules(path: SchemaPathTree<NewAccount>) {
  nameRules(path.firstName, $localize`Enter your first name.`);
  nameRules(path.lastName, $localize`Enter your last name.`);
  newPasswordRules(path.password);
}

/** The names trimmed, as the backend keeps them. */
export function newAccountRequest(account: NewAccount): NewAccount {
  return {
    firstName: account.firstName.trim(),
    lastName: account.lastName.trim(),
    password: account.password,
  };
}

/** The fields of a new account: first and last name side by side, then the password. */
@Component({
  selector: 'app-new-account-fields',
  imports: [FormField, UiFormField, UiInput, UiPasswordInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-6' },
  template: `
    <div class="grid items-start gap-4 sm:grid-cols-2">
      <ui-form-field label="First name" i18n-label [error]="firstNameError()">
        <input uiInput autocomplete="given-name" [formField]="account().firstName" />
      </ui-form-field>
      <ui-form-field label="Last name" i18n-label [error]="lastNameError()">
        <input uiInput autocomplete="family-name" [formField]="account().lastName" />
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
        <input uiInput autocomplete="new-password" [formField]="account().password" />
      </ui-password-input>
    </ui-form-field>
  `,
})
export class NewAccountFields {
  readonly account = input.required<FieldTree<NewAccount>>();

  protected readonly firstNameError = computed(() => fieldError(this.account().firstName()));
  protected readonly lastNameError = computed(() => fieldError(this.account().lastName()));
  protected readonly passwordError = computed(() => fieldError(this.account().password()));
}
