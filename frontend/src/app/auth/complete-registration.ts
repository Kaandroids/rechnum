import { HttpStatusCode } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { form, FormField, submit } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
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
import { Session } from './session';

type State = 'loading' | 'ready' | 'completed' | 'invalid' | 'failed';

/**
 * Opened from the emailed link (ADR 0008): the account is created when the password is chosen, and
 * the user is signed in with it (ADR 0023).
 */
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
      @switch (state()) {
        @case ('loading') {
          <p role="status" class="text-muted" i18n>Loading…</p>
        }
        @case ('completed') {
          <!-- Only when the new session could not be taken up: the account exists all the same. -->
          <div class="flex flex-col gap-6">
            <h1 #heading uiHeading tabindex="-1" class="outline-none" i18n>
              Your account is <mark uiMarker>ready.</mark>
            </h1>
            <p class="text-muted" i18n>You can now sign in with your email and password.</p>
            <a uiButton routerLink="/login" i18n>Sign in</a>
          </div>
        }
        @case ('invalid') {
          <div class="flex flex-col gap-6">
            <h1 #heading uiHeading tabindex="-1" class="outline-none" i18n>
              This link no longer works
            </h1>
            <!-- A completion whose answer got lost also ends here, so the text covers that case too. -->
            <p class="text-muted" i18n>
              A link is valid for 24 hours and works only once. If you have just chosen your
              password with it, your account is ready and you can sign in. Otherwise sign up again.
            </p>
            <div class="flex flex-wrap gap-3">
              <a uiButton routerLink="/sign-up" i18n>Sign up again</a>
              <a uiButton="secondary" routerLink="/login" i18n>Sign in</a>
            </div>
          </div>
        }
        @case ('failed') {
          <div class="flex flex-col gap-5">
            <h1 uiHeading i18n>Set up your account</h1>
            <!-- Emptied while it retries, so the same message is read out again if it fails again. -->
            @if (loadFailure(); as message) {
              <ui-alert>{{ message }}</ui-alert>
            }
            <div>
              <!-- Stays while it retries, so focus is not lost with it. -->
              <button
                uiButton="secondary"
                type="button"
                [attr.aria-disabled]="loading() || null"
                (click)="retry()"
                i18n
              >
                Try again
              </button>
            </div>
          </div>
        }
        @case ('ready') {
          <form class="flex flex-col gap-6" novalidate (submit)="onSubmit($event)">
            <div class="flex flex-col gap-3">
              <h1 #heading uiHeading tabindex="-1" class="outline-none" i18n>
                Set up your account
              </h1>
              <!--
                Completing signs the user in (ADR 0023), so whose account this is must be clear
                before the password is chosen: a link sent on by someone else opens their account.
              -->
              <p class="text-muted" i18n>
                For <strong class="break-all text-ink">{{ email() }}</strong
                >. If this is not your address, do not continue: the account belongs to whoever
                reads that mailbox.
              </p>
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
      }
    </app-auth-layout>
  `,
})
export class CompleteRegistration {
  private readonly auth = inject(AuthService);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');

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

  /** The address the link creates the account for. */
  protected readonly email = signal<string | null>(null);
  private readonly ended = signal<'completed' | 'invalid' | 'failed' | null>(null);
  protected readonly state = computed<State>(
    () => this.ended() ?? (this.email() ? 'ready' : 'loading'),
  );
  protected readonly loading = signal(false);
  /** Why the address could not be loaded, e.g. how long to wait after too many attempts. */
  protected readonly loadFailure = signal<string | null>(null);
  /** Why creating the account failed, shown above the form. */
  protected readonly failure = signal<string | null>(null);

  constructor() {
    effect(() => {
      const token = this.token();
      untracked(() => void this.load(token));
    });
  }

  protected async retry(): Promise<void> {
    if (!this.loading()) {
      await this.load(this.token(), true);
    }
  }

  protected async onSubmit(event: Event) {
    event.preventDefault();
    await submit(this.accountForm, async () => {
      await this.complete();
      return undefined;
    });
  }

  /** With `retrying`, the failure and its button stay until the answer is there. */
  private async load(token: string | undefined, retrying = false): Promise<void> {
    this.email.set(null);
    this.loadFailure.set(null);
    if (!retrying) {
      this.ended.set(null);
    }
    if (!token) {
      this.end('invalid');
      return;
    }
    this.loading.set(true);
    let email: string;
    try {
      email = (await firstValueFrom(this.auth.previewRegistration({ token }))).email;
    } catch (error) {
      if (this.outdated(token)) {
        return;
      }
      this.loading.set(false);
      const failure = apiFailure(error);
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.BadRequest) {
        this.end('invalid');
      } else {
        // Focus stays on the button to try again.
        this.loadFailure.set(apiFailureMessage(failure));
        this.ended.set('failed');
      }
      return;
    }
    if (this.outdated(token)) {
      return;
    }
    this.loading.set(false);
    this.email.set(email);
    this.ended.set(null);
    this.focusHeading();
  }

  private async complete() {
    const token = this.token();
    this.failure.set(null);
    // Before, not after: completing replaces the refresh cookie, and logging out would clear it.
    // A browser signed in to another account is signed out even if the link then turns out used.
    await this.session.endForAnotherAccount();
    try {
      await firstValueFrom(
        this.auth.completeRegistration({
          token: token ?? '',
          password: this.model().password,
          firstName: this.model().firstName.trim(),
          lastName: this.model().lastName.trim(),
        }),
      );
    } catch (error) {
      if (this.outdated(token)) {
        return;
      }
      const failure = apiFailure(error);
      // Name and password are validated above, so a rejection means the token: unknown, used or
      // expired.
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.BadRequest) {
        this.end('invalid');
      } else {
        this.failure.set(apiFailureMessage(failure));
      }
      return;
    }
    // Signed in by the backend (ADR 0023), also when the user has left the page meanwhile.
    const signedIn = await this.session.refresh();
    if (this.outdated(token)) {
      return;
    }
    if (signedIn) {
      // The shell takes a user without an organization to setting one up.
      await this.router.navigateByUrl('/');
    } else {
      this.end('completed');
    }
  }

  /** Left, or another link opened on the page: an answer for this one no longer applies. */
  private outdated(token: string | undefined): boolean {
    return this.destroyRef.destroyed || token !== this.token();
  }

  /** The new content replaces the old, which screen readers do not announce: its heading is read. */
  private end(state: 'completed' | 'invalid'): void {
    this.ended.set(state);
    this.focusHeading();
  }

  private focusHeading(): void {
    afterNextRender(() => this.heading()?.nativeElement.focus(), { injector: this.injector });
  }
}
