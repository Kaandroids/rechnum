import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http';
import { form, FormField, submit } from '@angular/forms/signals';
import { firstValueFrom } from 'rxjs';
import { InvitationsService, InviteRequest } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { emailRules } from '../auth/email-rules';
import { fieldError } from '../auth/field-error';
import { UiAlert, UiButton, UiFormField, UiInput, UiSelect } from '../ui';
import { Organizations } from './organizations';
import { compareRoles, roleLabel } from './roles';

type Role = InviteRequest.RoleEnum;

/** What a role may do, said where it is chosen. */
const ROLE_HINTS: Record<Role, string> = {
  OWNER: $localize`Everything, including making and removing owners.`,
  ADMIN: $localize`Change the organization's details, invite and manage members.`,
  ACCOUNTANT: $localize`Work with invoices.`,
  VIEWER: $localize`See the organization and its members.`,
};

/**
 * Invites a person by email with a role. Only owners may make someone an owner, so others are not
 * offered the role; the backend checks it as well.
 */
@Component({
  selector: 'app-invite-member',
  imports: [FormField, UiAlert, UiButton, UiFormField, UiInput, UiSelect],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <form
      class="flex flex-col gap-5 rounded-lg border border-subtle bg-surface p-8"
      novalidate
      aria-labelledby="invite-heading"
      (submit)="onSubmit($event)"
    >
      <div class="flex flex-col gap-1">
        <h2 id="invite-heading" class="font-display text-xl font-extrabold" i18n>
          Invite a member
        </h2>
        <!-- 7 days: InvitationService.VALIDITY in the backend; change both together. -->
        <p class="text-muted" i18n>
          We send a link that is valid for 7 days. Without an account, one is created when the
          invitation is accepted.
        </p>
      </div>
      @if (failure(); as message) {
        <ui-alert>{{ message }}</ui-alert>
      }
      <div class="grid items-start gap-5 sm:grid-cols-2">
        <ui-form-field label="Email" i18n-label [error]="emailError()">
          <input #email uiInput type="email" autocomplete="off" [formField]="inviteForm.email" />
        </ui-form-field>
        <ui-form-field label="Role" i18n-label [hint]="hint()">
          <select uiSelect [formField]="inviteForm.role">
            @for (role of roles(); track role) {
              <option [value]="role">{{ label(role) }}</option>
            }
          </select>
        </ui-form-field>
      </div>
      <div class="flex flex-wrap gap-3">
        <!-- Not disabled: focus would fall to the page, and stay lost if the invitation fails. -->
        <button
          uiButton
          type="submit"
          [attr.aria-disabled]="inviteForm().submitting() || null"
          i18n
        >
          Send invitation
        </button>
        <button uiButton="secondary" type="button" (click)="cancelled.emit()" i18n>Cancel</button>
      </div>
    </form>
  `,
})
export class InviteMember {
  /** The invitation went out to this address. */
  readonly sent = output<string>();
  readonly cancelled = output();

  private readonly api = inject(InvitationsService);
  private readonly organizations = inject(Organizations);
  private readonly email = viewChild.required<ElementRef<HTMLInputElement>>('email');
  private readonly injector = inject(Injector);

  /** Owners may grant every role; anyone else every role but owner. */
  protected readonly roles = computed(() =>
    (Object.keys(ROLE_HINTS) as Role[])
      .filter(
        (role) =>
          role !== 'OWNER' || this.organizations.current()?.permissions.includes('MANAGE_OWNERS'),
      )
      .sort(compareRoles),
  );

  private readonly model = signal<{ email: string; role: Role }>({
    email: '',
    role: 'ACCOUNTANT',
  });
  protected readonly inviteForm = form(this.model, (path) =>
    emailRules(path.email, $localize`Enter the email address of the person to invite.`),
  );
  // Only while the refused address is still in the field: editing it makes the error go away.
  protected readonly emailError = computed(() =>
    this.alreadyMember() !== null && this.model().email.toLowerCase() === this.alreadyMember()
      ? $localize`This person is already a member of the organization.`
      : fieldError(this.inviteForm.email()),
  );
  protected readonly hint = computed(() => ROLE_HINTS[this.model().role]);
  protected readonly label = roleLabel;
  protected readonly failure = signal<string | null>(null);
  /** The address the backend found to be a member already. */
  private readonly alreadyMember = signal<string | null>(null);

  constructor() {
    afterNextRender(() => this.email().nativeElement.focus());
    // A role no longer offered, e.g. after losing the owner's rights, is not sent behind the
    // user's back.
    effect(() => {
      const roles = this.roles();
      if (!roles.includes(this.model().role)) {
        untracked(() => this.model.update((model) => ({ ...model, role: 'ACCOUNTANT' })));
      }
    });
  }

  protected async onSubmit(event: Event) {
    event.preventDefault();
    this.alreadyMember.set(null);
    await submit(this.inviteForm, async () => {
      await this.invite();
      return undefined;
    });
    // An error at the field is read out with it once focus is there; otherwise it appears silently.
    if (this.emailError()) {
      afterNextRender(() => this.email().nativeElement.focus(), { injector: this.injector });
    }
  }

  private async invite() {
    this.failure.set(null);
    // An email field's value has no surrounding spaces: the browser strips them (HTML standard).
    const { email, role } = this.model();
    try {
      await firstValueFrom(this.api.invite({ email, role }));
      this.sent.emit(email);
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === HttpStatusCode.Conflict) {
        // Compared as the backend compares addresses: case does not make another person.
        this.alreadyMember.set(email.toLowerCase());
      } else if (error instanceof HttpErrorResponse && error.status === HttpStatusCode.Forbidden) {
        // The user's rights may have changed meanwhile: with the list reloaded, the page closes the
        // form if they may no longer invite, and the role choice follows what they may grant. The
        // backend also refuses to change an open invitation whose role the user may not grant.
        await this.organizations.selectAny().catch(() => undefined);
        this.failure.set(
          $localize`You may not invite with this role, or this address has an open invitation with a role you may not change.`,
        );
      } else {
        this.failure.set(apiFailureMessage(apiFailure(error)));
      }
    }
  }
}
