import { HttpStatusCode } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { Line, UserOrganization } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { AuthLayout } from '../auth/auth-layout';
import { Session } from '../auth/session';
import {
  UiAlert,
  UiButton,
  UiFormField,
  UiHeading,
  UiIcon,
  UiInput,
  UiLink,
  UiMarker,
  UiSelect,
  UiTag,
} from '../ui';
import { FOCUS_OUTLINE, focusOnceDrawn } from '../ui/focus';
import { CODES, key, label, lineName, LineCode, MOST_LINES } from './lines-of-business';
import { Organizations } from './organizations';
import { germanTaxNumber, germanVatId, taxIdWritten } from './tax-ids';
import { SetupSample } from './setup-sample';

type Step = 1 | 2 | 3 | 4;
type Field = 'name' | 'street' | 'postcode' | 'city' | 'lines' | 'vatId' | 'taxNumber';
type Errors = Partial<Record<Field, string>>;

/** The field each error is said at, in the order focus goes to the first. */
const FIELD_SELECTORS: Record<Field, string> = {
  name: '[data-field="name"]',
  street: '[data-field="street"]',
  postcode: '[data-field="postcode"]',
  city: '[data-field="city"]',
  lines: '[data-code]',
  vatId: '[data-field="vat-id"]',
  taxNumber: '[data-field="tax-number"]',
};

/**
 * Where a user without an organization starts: they set one up in four steps (#516, design canvas
 * "Organisation einrichten", version "v2 Vereinbart") and become its owner. Its type, its name and
 * head office, its lines of business and its tax ids are gathered here and sent in one request, so
 * nothing is set up halfway (ADR 0064).
 */
@Component({
  selector: 'app-create-organization',
  imports: [
    AuthLayout,
    SetupSample,
    UiAlert,
    UiButton,
    UiFormField,
    UiHeading,
    UiIcon,
    UiInput,
    UiLink,
    UiMarker,
    UiSelect,
    UiTag,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-auth-layout>
      <app-setup-sample
        authAside
        [step]="step()"
        [name]="name().trim()"
        [street]="street().trim()"
        [postcode]="postcode().trim()"
        [city]="city().trim()"
        [line]="mainName()"
        [vatId]="vatIdShown()"
        [smallBusiness]="smallBusiness()"
      />
      <form class="flex flex-col gap-6" novalidate (submit)="next($event)">
        <div class="flex flex-col gap-2">
          <span id="step-of" class="font-mono text-xs tracking-wider text-muted uppercase" i18n
            >Step {{ step() }} of 4</span
          >
          <div class="grid grid-cols-4 gap-1.5" aria-hidden="true">
            @for (each of [1, 2, 3, 4]; track each) {
              <span
                class="h-1.5 rounded-full"
                [class.bg-ink]="each < step()"
                [class.bg-marker]="each === step()"
                [class.bg-subtle]="each > step()"
              ></span>
            }
          </div>
        </div>

        <!-- Disabled as a whole while the organization is created: nothing changes meanwhile. -->
        <fieldset class="flex min-w-0 flex-col gap-6" [disabled]="saving() || created() !== null">
          @switch (step()) {
            @case (1) {
              <div class="flex flex-col gap-3">
                <h1 uiHeading tabindex="-1" aria-describedby="step-of" class="outline-none" i18n>
                  What do you use <mark uiMarker>rechnum</mark> for?
                </h1>
                <p class="text-muted" i18n>
                  What rechnum asks you depends on it. The type cannot be changed later.
                </p>
              </div>
              <div
                role="radiogroup"
                aria-label="Type of organization"
                i18n-aria-label
                class="flex flex-col gap-3"
              >
                <label
                  class="flex cursor-pointer items-start gap-3 rounded-lg border-2 border-ink bg-surface px-4 py-3.5"
                >
                  <input type="radio" name="type" class="mt-1 size-4 accent-ink" checked />
                  <span class="flex flex-col gap-0.5">
                    <span class="font-bold" i18n>For our company</span>
                    <span class="text-sm text-muted" i18n
                      >Check incoming invoices, assign accounts and hand them to the
                      bookkeeping.</span
                    >
                  </span>
                </label>
                <!-- Shown, not open yet: advisor and bookkeeping firms come with mandates (ADR 0021). -->
                <label
                  class="flex cursor-not-allowed items-start gap-3 rounded-lg border border-dashed border-line bg-ground px-4 py-3.5"
                >
                  <input
                    type="radio"
                    name="type"
                    class="mt-1 size-4"
                    disabled
                    aria-describedby="type-soon"
                  />
                  <span class="flex flex-col gap-0.5">
                    <span class="flex flex-wrap items-center gap-2 font-bold text-muted">
                      <span i18n>As a tax advisor or bookkeeping firm</span>
                      <ui-tag id="type-soon" tone="info" i18n="organization type|Coming soon"
                        >Coming soon</ui-tag
                      >
                    </span>
                    <span class="text-sm text-muted" i18n
                      >Look after clients and check their invoices. Not available yet.</span
                    >
                  </span>
                </label>
              </div>
            }
            @case (2) {
              <div class="flex flex-col gap-3">
                <h1
                  uiHeading
                  tabindex="-1"
                  aria-describedby="step-of"
                  class="outline-none wrap-anywhere"
                  i18n
                >
                  Your <mark uiMarker>company.</mark>
                </h1>
                <p class="text-muted" i18n>
                  You become its owner and can invite your team afterwards.
                </p>
              </div>
              <ui-form-field label="Name of the organization" i18n-label [error]="errors().name">
                <input
                  uiInput
                  data-field="name"
                  autocomplete="organization"
                  maxlength="200"
                  [value]="name()"
                  (input)="name.set(value($event)); clear('name')"
                />
              </ui-form-field>
              <fieldset class="flex min-w-0 flex-col gap-4">
                <legend class="mb-1 text-sm font-semibold" i18n>Head office</legend>
                <p class="-mt-2 text-sm text-muted" i18n>
                  As invoices to you print the address. By it rechnum tells whether an invoice is
                  addressed to your company.
                </p>
                <ui-form-field label="Street and number" i18n-label [error]="errors().street">
                  <input
                    uiInput
                    data-field="street"
                    autocomplete="address-line1"
                    maxlength="200"
                    [value]="street()"
                    (input)="street.set(value($event)); clear('street')"
                  />
                </ui-form-field>
                <div class="grid grid-cols-[7rem_minmax(0,1fr)] gap-3">
                  <ui-form-field label="Postcode" i18n-label [error]="errors().postcode">
                    <input
                      uiInput
                      data-field="postcode"
                      autocomplete="postal-code"
                      inputmode="numeric"
                      maxlength="5"
                      [value]="postcode()"
                      (input)="postcode.set(value($event)); clear('postcode')"
                    />
                  </ui-form-field>
                  <ui-form-field label="City" i18n-label [error]="errors().city">
                    <input
                      uiInput
                      data-field="city"
                      autocomplete="address-level2"
                      maxlength="100"
                      [value]="city()"
                      (input)="city.set(value($event)); clear('city')"
                    />
                  </ui-form-field>
                </div>
                <!-- Germany only for now, as every site: rechnum keeps German books. -->
                <div class="flex flex-col gap-1">
                  <span class="text-sm font-bold" i18n>Country</span>
                  <span class="text-sm font-bold" i18n>Germany</span>
                  <span class="text-sm text-muted" i18n
                    >rechnum keeps the books of German companies: sites are in Germany.</span
                  >
                </div>
              </fieldset>
            }
            @case (3) {
              <div class="flex flex-col gap-3">
                <h1 uiHeading tabindex="-1" aria-describedby="step-of" class="outline-none" i18n>
                  What do you earn <mark uiMarker>your money</mark> with?
                </h1>
                <p class="text-muted" i18n>
                  By it rechnum proposes an account of the chart (SKR 03) for each position. At
                  least one line of business, several are welcome.
                </p>
              </div>
              <div class="flex flex-col gap-3">
                <span id="lines-label" class="text-sm font-semibold" i18n>Lines of business</span>
                @if (errors().lines; as error) {
                  <span id="lines-error" class="text-sm font-semibold text-danger">{{
                    error
                  }}</span>
                }
                <div
                  role="group"
                  aria-labelledby="lines-label"
                  [attr.aria-describedby]="errors().lines ? 'lines-error' : null"
                  class="flex flex-wrap gap-2"
                >
                  @for (code of codes; track code) {
                    <button
                      type="button"
                      class="inline-flex min-h-10 max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-left text-sm font-bold wrap-anywhere"
                      [class]="chipOutline"
                      [class.border-line-strong]="!chosen(code)"
                      [class.bg-surface]="!chosen(code)"
                      [class.border-ink]="chosen(code)"
                      [class.bg-ink]="chosen(code)"
                      [class.text-white]="chosen(code)"
                      [attr.aria-pressed]="chosen(code)"
                      [attr.aria-describedby]="errors().lines ? 'lines-error' : null"
                      [attr.data-code]="code"
                      (click)="toggle(code)"
                    >
                      @if (chosen(code)) {
                        <ui-icon name="check" [size]="14" />
                      }
                      {{ label(code) }}
                    </button>
                  }
                  @for (line of ownLines(); track line.own; let index = $index) {
                    <button
                      type="button"
                      class="inline-flex min-h-10 max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-ink bg-ink px-3.5 py-1.5 text-left text-sm font-bold wrap-anywhere text-white"
                      [class]="chipOutline"
                      [attr.aria-label]="removeLabel(line.own ?? '')"
                      [attr.data-remove]="index"
                      (click)="remove(line, index)"
                    >
                      <ui-icon class="shrink-0" name="check" [size]="14" />
                      <span class="min-w-0">{{ line.own }}</span>
                      <ui-icon class="shrink-0" name="close" [size]="14" />
                    </button>
                  }
                </div>
              </div>
              <ui-form-field
                label="Own line of business (optional)"
                i18n-label
                hint="If none fits, in your own words, up to 80 characters."
                i18n-hint
                [error]="ownError()"
              >
                <div class="flex gap-2">
                  <input
                    uiInput
                    data-field="own"
                    maxlength="80"
                    placeholder="For example photo studio"
                    i18n-placeholder
                    [value]="ownDraft()"
                    (input)="ownDraft.set(value($event)); ownError.set(null)"
                    (keydown.enter)="$event.preventDefault(); addOwn()"
                  />
                  <button
                    uiButton="secondary"
                    type="button"
                    class="shrink-0"
                    (click)="addOwn()"
                    i18n
                  >
                    Add
                  </button>
                </div>
              </ui-form-field>
              @if (lines().length > 1) {
                <ui-form-field
                  label="Main line of business"
                  i18n-label
                  hint="rechnum weighs it first when it proposes accounts."
                  i18n-hint
                >
                  <select uiSelect data-field="main" (change)="main.set(value($event))">
                    @for (line of lines(); track key(line)) {
                      <option [value]="key(line)" [selected]="key(line) === mainKey()">
                        {{ lineName(line) }}
                      </option>
                    }
                  </select>
                </ui-form-field>
              }
              <p class="text-sm text-muted" data-chosen i18n>{{ lines().length }} chosen</p>
              <!-- An own line added or removed shows only as a chip: said to a screen reader. -->
              <span class="sr-only" role="status">{{ announced() }}</span>
              <!-- The own field's error, said at once: focus is on the field already, so its
                   description is not read again. -->
              <span class="sr-only" role="alert">{{ ownError() }}</span>
            }
            @case (4) {
              <div class="flex flex-col gap-3">
                <h1 uiHeading tabindex="-1" aria-describedby="step-of" class="outline-none" i18n>
                  Your <mark uiMarker>tax ids.</mark>
                </h1>
                <p class="text-muted" i18n>
                  Optional. By them rechnum tells whether an invoice is addressed to your company
                  and which input tax you deduct. You can also add them later in the settings.
                </p>
              </div>
              @if (failure(); as message) {
                <ui-alert id="setup-failure" tabindex="-1">{{ message }}</ui-alert>
              }
              <ui-form-field
                label="VAT id (optional)"
                i18n-label
                hint="For example DE123456788."
                i18n-hint
                [error]="errors().vatId"
              >
                <input
                  uiInput
                  data-field="vat-id"
                  maxlength="40"
                  [value]="vatId()"
                  (input)="vatId.set(value($event)); clear('vatId')"
                />
              </ui-form-field>
              <ui-form-field
                label="Tax number (optional)"
                i18n-label
                hint="As your tax office issued it, for example 214/5678/1234."
                i18n-hint
                [error]="errors().taxNumber"
              >
                <input
                  uiInput
                  data-field="tax-number"
                  maxlength="40"
                  [value]="taxNumber()"
                  (input)="taxNumber.set(value($event)); clear('taxNumber')"
                />
              </ui-form-field>
              <label
                class="flex cursor-pointer items-start gap-3 rounded-lg border border-line px-3.5 py-3"
              >
                <input
                  type="checkbox"
                  data-field="small-business"
                  class="mt-0.5 size-5 shrink-0 accent-ink"
                  aria-labelledby="small-business-label"
                  aria-describedby="small-business-hint"
                  [checked]="smallBusiness()"
                  (change)="smallBusiness.set(checked($event))"
                />
                <span class="flex flex-col gap-0.5">
                  <span id="small-business-label" class="font-bold" i18n
                    >We are a small business under § 19 UStG</span
                  >
                  <span id="small-business-hint" class="text-sm text-muted" i18n
                    >Then you show no VAT and cannot deduct the input tax of invoices to you.</span
                  >
                </span>
              </label>
            }
          }
        </fieldset>

        <div class="flex flex-wrap items-center gap-3">
          @if (step() > 1) {
            <button
              uiButton="secondary"
              type="button"
              [attr.aria-disabled]="saving() || created() !== null || null"
              (click)="back()"
              i18n
            >
              Back
            </button>
          }
          <button
            uiButton
            type="submit"
            class="flex-1 whitespace-nowrap"
            data-next
            [attr.aria-disabled]="saving() || null"
          >
            @if (step() < 4) {
              <ng-container i18n>Next</ng-container>
            } @else if (saving()) {
              <span
                class="size-4 rounded-full border-2 border-white/35 border-t-white motion-safe:animate-spin"
                aria-hidden="true"
              ></span>
              <ng-container i18n>Creating …</ng-container>
            } @else {
              <ng-container i18n="setup step|Create organization">Create organization</ng-container>
            }
          </button>
        </div>
        <!-- Signing out can fail on any step: said where it was tried. -->
        @if (signOutFailure(); as message) {
          <ui-alert>{{ message }}</ui-alert>
        }
        <p class="text-sm text-muted" i18n>
          Signed in with the wrong account?
          <button uiLink type="button" [attr.aria-disabled]="saving() || null" (click)="logout()">
            Sign out
          </button>
        </p>
      </form>
    </app-auth-layout>
  `,
})
export class CreateOrganization {
  private readonly organizations = inject(Organizations);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  protected readonly codes = CODES;
  protected readonly label = label;
  protected readonly key = key;
  protected readonly lineName = lineName;
  protected readonly name = signal('');
  protected readonly chipOutline = FOCUS_OUTLINE;

  protected readonly step = signal<Step>(1);
  protected readonly street = signal('');
  protected readonly postcode = signal('');
  protected readonly city = signal('');
  protected readonly lines = signal<Line[]>([]);
  protected readonly main = signal<string | null>(null);
  protected readonly ownDraft = signal('');
  protected readonly ownError = signal<string | null>(null);
  protected readonly announced = signal<string | null>(null);
  protected readonly vatId = signal('');
  protected readonly taxNumber = signal('');
  protected readonly smallBusiness = signal(false);
  protected readonly errors = signal<Errors>({});
  protected readonly saving = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly signOutFailure = signal<string | null>(null);

  // Kept when selecting it fails, so trying again does not create a second organization.
  protected readonly created = signal<UserOrganization | null>(null);

  protected readonly ownLines = computed(() => this.lines().filter((line) => !line.code));
  // The one named, while it is chosen; else the first, as the server takes it.
  protected readonly mainKey = computed(() => {
    const keys = this.lines().map(key);
    const main = this.main();
    return main !== null && keys.includes(main) ? main : (keys[0] ?? null);
  });
  protected readonly mainName = computed(() => {
    const main = this.lines().find((line) => key(line) === this.mainKey());
    return main ? lineName(main) : null;
  });
  protected readonly vatIdShown = computed(() => {
    const id = taxIdWritten(this.vatId()).toUpperCase();
    return id && germanVatId(id) ? id : null;
  });

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected clear(field: Field): void {
    this.errors.update((errors) => {
      const rest = { ...errors };
      delete rest[field];
      return rest;
    });
  }

  protected chosen(code: LineCode): boolean {
    return this.lines().some((line) => line.code === code);
  }

  protected toggle(code: LineCode): void {
    // The limit is said at the list, where the person pressed: focus stays on the chip.
    if (!this.chosen(code) && this.lines().length >= MOST_LINES) {
      this.errors.update((errors) => ({ ...errors, lines: this.mostSaid() }));
      return;
    }
    this.lines.update((lines) =>
      this.chosen(code) ? lines.filter((line) => line.code !== code) : [...lines, { code }],
    );
    this.clear('lines');
    this.announced.set(null);
  }

  /** Several ways of writing one line of business are one; words that name a listed one choose it. */
  protected addOwn(): void {
    const own = this.ownDraft().trim().replace(/\s+/g, ' ');
    if (!own) {
      this.sayOwnError($localize`Please describe the line of business.`);
      return;
    }
    const listed = CODES.find((code) => label(code).toLowerCase() === own.toLowerCase());
    const line: Line = listed ? { code: listed } : { own };
    if (this.lines().some((each) => key(each) === key(line))) {
      this.sayOwnError($localize`This line of business is chosen already.`);
      return;
    }
    if (this.lines().length >= MOST_LINES) {
      this.sayOwnError(this.mostSaid());
      return;
    }
    this.lines.update((lines) => [...lines, line]);
    this.ownDraft.set('');
    this.clear('lines');
    this.announced.set($localize`${lineName(line)}:line: added.`);
  }

  /** Its button goes with it: focus goes to the next own one, else the one before, else the field. */
  protected remove(line: Line, index: number): void {
    this.lines.update((lines) => lines.filter((each) => key(each) !== key(line)));
    this.announced.set($localize`${line.own ?? ''}:line: removed.`);
    const left = this.ownLines().length;
    this.focus(left > 0 ? `[data-remove="${Math.min(index, left - 1)}"]` : '[data-field="own"]');
  }

  protected removeLabel(own: string): string {
    return $localize`Remove ${own}:line:`;
  }

  protected back(): void {
    // Created already: what it was created with no longer changes, and the notice stays.
    if (this.saving() || this.created() !== null) {
      return;
    }
    this.errors.set({});
    this.failure.set(null);
    this.go((this.step() - 1) as Step);
  }

  /** Next, once the step's own fields are right; the last step creates the organization. */
  protected async next(event: Event): Promise<void> {
    event.preventDefault();
    if (this.saving()) {
      return;
    }
    const errors = this.check(this.step());
    this.errors.set(errors);
    const first = (Object.keys(FIELD_SELECTORS) as Field[]).find((field) => errors[field]);
    if (first) {
      this.focus(FIELD_SELECTORS[first]);
      return;
    }
    if (this.step() < 4) {
      this.go((this.step() + 1) as Step);
      return;
    }
    await this.create();
  }

  protected async logout() {
    // Not while the organization is created: its answer would come after the session ended.
    if (this.saving()) {
      return;
    }
    this.signOutFailure.set(null);
    try {
      await this.session.logout();
      await this.router.navigateByUrl('/login');
    } catch {
      this.signOutFailure.set($localize`We could not sign you out. Please try again.`);
    }
  }

  private go(step: Step): void {
    this.step.set(step);
    this.focus('h1');
  }

  private focus(selector: string): void {
    focusOnceDrawn(this.host, selector, this.injector);
  }

  // At most as many as the server takes: said where the person adds, not first when creating.
  private mostSaid(): string {
    return $localize`At most ${MOST_LINES}:most: lines of business.`;
  }

  // Emptied first, so the same error said twice is said again.
  private sayOwnError(error: string): void {
    this.ownError.set(null);
    afterNextRender(() => this.ownError.set(error), { injector: this.injector });
    this.focus('[data-field="own"]');
  }

  /** What the step lacks, as the server's rules: the head office whole, a line of business, tax ids as built. */
  private check(step: Step): Errors {
    const errors: Errors = {};
    if (step === 2) {
      const name = this.name().trim();
      if (!name) {
        errors.name = $localize`Enter the name of the organization.`;
      } else if (name.length > 200) {
        errors.name = $localize`This name is too long.`;
      }
      if (!this.street().trim()) {
        errors.street = $localize`Enter the street and number.`;
      }
      if (!/^\d{5}$/.test(this.postcode().trim())) {
        errors.postcode = $localize`A German postcode has five digits.`;
      }
      if (!this.city().trim()) {
        errors.city = $localize`Enter the city.`;
      }
    }
    if (step === 3 && this.lines().length === 0) {
      errors.lines = $localize`Choose at least one line of business: rechnum proposes the accounts by it.`;
    }
    if (step === 4) {
      if (!germanVatId(this.vatId())) {
        errors.vatId = $localize`A VAT id is not built like this; for example DE123456788.`;
      }
      if (!germanTaxNumber(this.taxNumber())) {
        errors.taxNumber = $localize`A tax number has 10, 11 or 13 digits; for example 37/123/45678.`;
      }
    }
    return errors;
  }

  private async create(): Promise<void> {
    // On the button, whose label says it creates: a field sent with Enter is disabled with the
    // rest, and focus would fall back to the page.
    this.host.querySelector<HTMLElement>('[data-next]')?.focus();
    this.saving.set(true);
    this.failure.set(null);
    try {
      let created = this.created();
      if (!created) {
        const lines = this.lines();
        const main = this.mainKey();
        created = await this.organizations.create({
          name: this.name().trim(),
          type: 'COMPANY',
          headOffice: {
            street: this.street().trim(),
            postcode: this.postcode().trim(),
            city: this.city().trim(),
          },
          linesOfBusiness: lines,
          mainLineOfBusiness: main === null ? null : lines.map(key).indexOf(main),
          taxIds: {
            vatId: taxIdWritten(this.vatId()).toUpperCase() || null,
            taxNumber: this.taxNumber().trim() || null,
            smallBusiness: this.smallBusiness(),
          },
        });
        // Gone meanwhile, the page closed: its answer is not applied.
        if (this.destroyRef.destroyed) {
          return;
        }
        this.created.set(created);
      }
      await this.organizations.select(created);
      await this.router.navigateByUrl('/');
    } catch (error) {
      if (this.destroyRef.destroyed) {
        return;
      }
      const failure = apiFailure(error);
      const message = apiFailureMessage(failure);
      this.failure.set(
        failure.kind === 'rejected' &&
          failure.status === HttpStatusCode.BadRequest &&
          !this.created()
          ? $localize`These details were not accepted. Please check them and try again.`
          : this.created()
            ? $localize`Your organization has been created, but we could not open it. ${message}:message:`
            : $localize`The organization could not be created. ${message}:message: What you entered is kept.`,
      );
      this.focus('#setup-failure');
    } finally {
      this.saving.set(false);
    }
  }
}
