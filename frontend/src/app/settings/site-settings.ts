import { HttpStatusCode } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';
import { apiFailure } from '../auth/api-failure';
import { NewSite, SettingsService, Site } from '../api';
import { Organizations } from '../organization/organizations';
import {
  UiAlert,
  UiButton,
  UiDialogs,
  UiFormField,
  UiIcon,
  UiInput,
  UiMenu,
  UiMenuItem,
  UiMenuSeparator,
  UiMenuTrigger,
  UiStatus,
  UiToast,
} from '../ui';
import { FOCUS_OUTLINE, focusOnceDrawn } from '../ui/focus';
import { saveFailure } from './save-failure';

/** A site being added (no id) or changed, as typed. */
interface Draft {
  id?: string;
  name: string;
  street: string;
  postcode: string;
  city: string;
}

/**
 * Every address of the organization invoices may be sent to (#442): later an invoice to one of
 * them counts as addressed to it (#443). One is the head office while any is left; the server
 * keeps that and answers every change with all sites as they now are.
 */
@Component({
  selector: 'app-site-settings',
  imports: [
    UiAlert,
    UiButton,
    UiFormField,
    UiIcon,
    UiInput,
    UiMenu,
    UiMenuItem,
    UiMenuSeparator,
    UiMenuTrigger,
    UiStatus,
    UiToast,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="flex flex-col gap-4">
      <p class="max-w-2xl text-sm text-muted" i18n>
        Every address of your company invoices may be sent to: the head office and other sites. An
        invoice to one of them will count as addressed to your company.
      </p>
      @if (sites().length === 0 && !draft()) {
        <div class="flex flex-col gap-1">
          <strong i18n>No site yet</strong>
          <span class="text-sm text-muted">
            @if (canEdit()) {
              <ng-container i18n
                >Add your company's address as it stands on invoices to you. The first one becomes
                the head office.</ng-container
              >
            } @else {
              <ng-container i18n
                >Owners and administrators can enter your company's addresses here.</ng-container
              >
            }
          </span>
        </div>
      }
      <!-- Cards of one size, the head office first as the server lists it, and adding as the last
           tile. The list keeps its role: a list laid out by its grid parent is no list to Safari. -->
      @if (sites().length > 0) {
        <div class="grid gap-3 sm:grid-cols-2">
          <ul role="list" class="contents" aria-labelledby="sites-heading">
            @for (site of sites(); track site.id) {
              <li
                class="flex items-start gap-3 rounded-md border border-subtle bg-surface px-4 py-3"
              >
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="flex flex-wrap items-center gap-2">
                    <strong class="break-words">{{ site.name }}</strong>
                    @if (site.headOffice) {
                      <ui-status tone="info" i18n>Head office</ui-status>
                    }
                  </span>
                  @if (site.street) {
                    <span class="text-sm break-words">{{ site.street }}</span>
                  }
                  @if (site.postcode || site.city) {
                    <span class="text-sm break-words">{{ site.postcode }} {{ site.city }}</span>
                  }
                  <span class="text-sm text-muted" i18n>Germany</span>
                </div>
                @if (canEdit()) {
                  <!-- One quiet button per site, its actions in a menu (design canvas version 165). -->
                  <button
                    [id]="'site-actions-' + site.id"
                    uiButton="icon"
                    size="small"
                    type="button"
                    class="border border-line bg-surface"
                    [attr.aria-label]="actionsLabel(site)"
                    [uiMenuTrigger]="actions"
                  >
                    <ui-icon name="more" />
                  </button>
                  <ui-menu #actions="ngMenu" edge="end" (itemSelected)="act(site, $event)">
                    <button uiMenuItem type="button" value="edit" i18n>Edit</button>
                    <!-- The head office is it already, and stays, as the setup requires it (#525):
                         another site is made the head office first. -->
                    @if (!site.headOffice) {
                      <button uiMenuItem type="button" value="head-office" i18n>
                        Make head office
                      </button>
                      <hr uiMenuSeparator />
                      <button uiMenuItem type="button" value="remove" class="text-danger!" i18n>
                        Remove
                      </button>
                    }
                  </ui-menu>
                }
              </li>
            }
          </ul>
          @if (canEdit() && !draft()) {
            <button
              id="sites-add"
              type="button"
              class="flex min-h-28 cursor-pointer items-center justify-center gap-2 rounded-md border-2 border-dashed border-line-strong bg-surface px-4 py-3 text-sm font-bold text-ink hover:bg-ground"
              [class]="tileOutline"
              (click)="add()"
            >
              <ui-icon name="add" />
              <ng-container i18n>Add site</ng-container>
            </button>
          }
        </div>
      }
      @if (draft(); as draft) {
        <!-- The page says what is missing, in its words and where it is, not the browser. -->
        <form
          novalidate
          class="flex flex-col gap-4 rounded-md border border-subtle bg-ground px-4 py-4"
          [attr.aria-labelledby]="'site-form-heading'"
          (submit)="$event.preventDefault(); saveDraft()"
        >
          <h3 id="site-form-heading" class="font-bold">
            @if (draft.id) {
              <ng-container i18n>Edit site</ng-container>
            } @else {
              <ng-container i18n>New site</ng-container>
            }
          </h3>
          <div class="grid gap-4 sm:grid-cols-3">
            <ui-form-field
              class="sm:col-span-3"
              label="Name (as on invoices to you)"
              i18n-label
              [required]="true"
              [error]="nameError()"
            >
              <input
                uiInput
                data-field="site-name"
                maxlength="200"
                aria-required="true"
                autocomplete="organization"
                [value]="draft.name"
                (input)="type('name', $event)"
              />
            </ui-form-field>
            <ui-form-field class="sm:col-span-3" label="Street and number" i18n-label>
              <input
                uiInput
                data-field="site-street"
                maxlength="200"
                autocomplete="address-line1"
                [value]="draft.street"
                (input)="type('street', $event)"
              />
            </ui-form-field>
            <ui-form-field label="Postcode" i18n-label [error]="postcodeError()">
              <input
                uiInput
                data-field="site-postcode"
                inputmode="numeric"
                maxlength="5"
                autocomplete="postal-code"
                [value]="draft.postcode"
                (input)="type('postcode', $event)"
                (blur)="postcodeLeft.set(true)"
              />
            </ui-form-field>
            <ui-form-field class="sm:col-span-2" label="City" i18n-label>
              <input
                uiInput
                data-field="site-city"
                maxlength="100"
                autocomplete="address-level2"
                [value]="draft.city"
                (input)="type('city', $event)"
              />
            </ui-form-field>
            <!-- Germany only for now: rechnum keeps German books; a site abroad comes when it is needed. -->
            <div class="flex flex-col gap-1 sm:col-span-3">
              <span class="text-sm font-bold" i18n>Country</span>
              <span class="text-sm font-bold" i18n>Germany</span>
              <span class="text-sm text-muted" i18n
                >rechnum keeps the books of German companies: sites are in Germany.</span
              >
            </div>
          </div>
          <div class="flex flex-wrap justify-end gap-3">
            <button uiButton="secondary" type="button" (click)="cancel()" i18n>Cancel</button>
            <button uiButton type="submit" [attr.aria-disabled]="busy() || null" i18n>Save</button>
          </div>
        </form>
      }
      <!-- Stays when a refusal turns the page read-only. -->
      @if (failure(); as message) {
        <ui-alert id="sites-failure" tabindex="-1">{{ message }}</ui-alert>
      }
      @if (canEdit() && !draft() && sites().length === 0) {
        <div>
          <button id="sites-add" uiButton="secondary" type="button" (click)="add()">
            <ui-icon name="add" />
            <ng-container i18n>Add site</ng-container>
          </button>
        </div>
      }
      <ui-toast />
    </div>
  `,
})
export class SiteSettings {
  private readonly api = inject(SettingsService);
  private readonly organizations = inject(Organizations);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly toast = viewChild.required(UiToast);
  private readonly dialogs = inject(UiDialogs);

  /** As the server holds them when the page loaded, the head office first. */
  readonly initial = input.required<Site[]>();
  /** All sites as the server now holds them, after each change. */
  readonly updated = output<Site[]>();

  protected readonly tileOutline = FOCUS_OUTLINE;
  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  protected readonly sites = linkedSignal(() => this.initial());
  protected readonly draft = signal<Draft | null>(null);
  // Errors show once the person tried to save, not while they start typing; a wrong postcode also
  // once its field is left. A missing name only then: it is missing while the form is new.
  private readonly tried = signal(false);
  protected readonly postcodeLeft = signal(false);
  protected readonly busy = signal(false);
  protected readonly failure = signal<string | null>(null);

  protected readonly nameError = computed(() =>
    this.tried() && !this.draft()?.name.trim() ? $localize`Please enter the name.` : null,
  );
  protected readonly postcodeError = computed(() => {
    const postcode = this.draft()?.postcode.trim() ?? '';
    return (this.tried() || this.postcodeLeft()) && postcode && !/^\d{5}$/.test(postcode)
      ? $localize`A German postcode has five digits.`
      : null;
  });

  /** Whether a site's form holds what is not saved: leaving it then asks first. */
  readonly dirty = computed(() => {
    const draft = this.draft();
    if (!draft) {
      return false;
    }
    const before = this.sites().find((site) => site.id === draft.id);
    return (['name', 'street', 'postcode', 'city'] as const).some(
      (part) => draft[part] !== (before?.[part] ?? ''),
    );
  });

  /** Back to the list as saved: a form open goes, and with it what was said about it. */
  reset(): void {
    this.draft.set(null);
    this.failure.set(null);
  }

  protected actionsLabel(site: Site): string {
    return $localize`Actions: ${site.name}:name:`;
  }

  protected act(site: Site, action: unknown): void {
    switch (action) {
      case 'edit':
        this.edit(site);
        break;
      case 'head-office':
        void this.makeHeadOffice(site);
        break;
      case 'remove':
        void this.remove(site);
        break;
    }
  }

  /** Opens the form for a new site; one open already keeps what is typed in it and takes focus. */
  add(): void {
    if (this.draft()) {
      this.focus('[data-field="site-name"]');
      return;
    }
    this.open({ name: '', street: '', postcode: '', city: '' });
  }

  // One form at a time: while one is open, what is typed in it is not dropped for another; focus
  // goes to it, so the person sees what waits to be saved or cancelled.
  private edit(site: Site): void {
    if (this.draft()) {
      this.focus('[data-field="site-name"]');
      return;
    }
    this.open({ ...site });
  }

  protected type(part: keyof Omit<Draft, 'id'>, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.draft.update((draft) => (draft ? { ...draft, [part]: value } : draft));
  }

  // Back where the person came from: the site's own actions, or Add site.
  protected cancel(): void {
    const id = this.draft()?.id;
    this.draft.set(null);
    this.focus(id ? `#site-actions-${id}` : '#sites-add');
  }

  protected async saveDraft(): Promise<void> {
    const draft = this.draft();
    if (!draft || this.busy()) {
      return;
    }
    this.tried.set(true);
    if (this.nameError() || this.postcodeError()) {
      this.focus(this.nameError() ? '[data-field="site-name"]' : '[data-field="site-postcode"]');
      return;
    }
    const site: NewSite = {
      name: draft.name.trim(),
      street: draft.street.trim(),
      postcode: draft.postcode.trim(),
      city: draft.city.trim(),
    };
    const done = await this.change(
      draft.id ? this.api.changeSite(draft.id, site) : this.api.addSite(site),
      draft.id,
    );
    if (done) {
      this.draft.set(null);
      this.toast().say($localize`Saved.`);
      this.focus(draft.id ? `#site-actions-${draft.id}` : '#sites-add');
    }
  }

  // Its menu item goes with the change: focus stays with the site, on its actions.
  private async makeHeadOffice(site: Site): Promise<void> {
    if (await this.change(this.api.makeHeadOffice(site.id), site.id)) {
      this.toast().say($localize`${site.name}:name: is now the head office.`);
      this.focus(`#site-actions-${site.id}`);
    }
  }

  // Asks first, as removing a member does (design canvas version 166). The site goes, and its
  // buttons with it: focus goes to Add site, or to the form still open for another site. A form
  // open for the site removed goes with it.
  private async remove(site: Site): Promise<void> {
    const confirmed = await this.dialogs.confirm({
      title: $localize`Remove ${site.name}:name:?`,
      text: $localize`Invoices to this address will then no longer count as addressed to your company.`,
      action: $localize`Remove`,
    });
    if (this.destroyRef.destroyed) {
      return;
    }
    // Cancelled: the dialog gives focus back to the site's actions.
    if (!confirmed) {
      return;
    }
    // Made the head office meanwhile, by someone else: it stays.
    const kept = $localize`The head office stays: make another site the head office first.`;
    if (!(await this.change(this.api.removeSite(site.id), site.id, kept))) {
      return;
    }
    if (this.draft()?.id === site.id) {
      this.draft.set(null);
    }
    this.toast().say($localize`${site.name}:name: is removed.`);
    this.focus(this.draft() ? '[data-field="site-name"]' : '#sites-add');
  }

  private open(draft: Draft): void {
    this.draft.set(draft);
    this.tried.set(false);
    this.postcodeLeft.set(false);
    this.failure.set(null);
    this.focus('[data-field="site-name"]');
  }

  /** Sends a change; true once the sites are as the server now holds them. */
  private async change(
    request: Observable<Site[]>,
    site?: string,
    conflict = $localize`Your company has as many sites as rechnum keeps.`,
  ): Promise<boolean> {
    if (this.busy()) {
      return false;
    }
    this.busy.set(true);
    this.failure.set(null);
    try {
      const sites = await firstValueFrom(request);
      if (this.destroyRef.destroyed) {
        return false;
      }
      this.sites.set(sites);
      this.updated.emit(sites);
      return true;
    } catch (error) {
      const { message, refused } = await saveFailure(error, this.organizations, {
        [HttpStatusCode.BadRequest]: $localize`This address was not accepted: a name, and a postcode of five digits or none.`,
        [HttpStatusCode.NotFound]: $localize`This site was removed meanwhile.`,
        [HttpStatusCode.Conflict]: conflict,
      });
      if (this.destroyRef.destroyed) {
        return false;
      }
      this.failure.set(message);
      if (refused) {
        this.draft.set(null);
      }
      const failure = apiFailure(error);
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.NotFound) {
        // Gone meanwhile: the list shows what is there now. A form open for that site goes with it;
        // one for another, or for a new site, keeps what was typed.
        if (this.draft()?.id === site) {
          this.draft.set(null);
        }
        await this.reload();
      } else if (
        failure.kind === 'rejected' &&
        failure.status === HttpStatusCode.Conflict &&
        site
      ) {
        // Made the head office meanwhile: the list shows which is it now, so the message can be followed.
        await this.reload();
      }
      this.focus('#sites-failure');
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  private async reload(): Promise<void> {
    try {
      const sites = await firstValueFrom(this.api.listSites());
      if (!this.destroyRef.destroyed) {
        this.sites.set(sites);
        this.updated.emit(sites);
      }
    } catch {
      // The failure above already says something went wrong; the list stays as it was.
    }
  }

  private focus(selector: string): void {
    focusOnceDrawn(this.host, selector, this.injector);
  }
}
