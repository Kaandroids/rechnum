import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import {
  IconName,
  UiChoiceGroup,
  UiFilterBar,
  UiFilterChip,
  UiFilterMenu,
  UiSearchField,
  ICONS,
  UiAlert,
  UiDateInput,
  UiButton,
  UiCard,
  UiDialogs,
  UiFormField,
  UiHeading,
  UiIcon,
  UiInput,
  UiMarker,
  UiMenu,
  UiMenuItem,
  UiMenuSeparator,
  UiMenuTrigger,
  UiSegment,
  UiSegmented,
  UiSelect,
  UiStatus,
  UiTooltip,
} from '..';

/** Shows every ui component in each state, for checking them in the browser while developing. */
@Component({
  selector: 'app-ui-preview',
  imports: [
    UiAlert,
    UiDateInput,
    UiChoiceGroup,
    UiFilterBar,
    UiFilterChip,
    UiFilterMenu,
    UiSearchField,
    UiButton,
    UiCard,
    UiFormField,
    UiHeading,
    UiIcon,
    UiInput,
    UiMarker,
    UiMenu,
    UiMenuItem,
    UiMenuSeparator,
    UiMenuTrigger,
    UiSegment,
    UiSegmented,
    UiSelect,
    UiStatus,
    UiTooltip,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="mx-auto flex max-w-5xl flex-col gap-12 px-6 py-14">
      <h1 uiHeading>ui components</h1>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Icon</h2>
        <!-- Every icon of the app, with the name to use: look here before drawing a new one. -->
        <ul class="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3">
          @for (icon of icons; track icon) {
            <li class="flex items-center gap-2.5 rounded-md border border-line px-3 py-2.5">
              <ui-icon [name]="icon" />
              <span class="font-mono text-xs">{{ icon }}</span>
            </li>
          }
        </ul>
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Filter bar</h2>
        <ui-filter-bar label="Search documents">
          <ui-segmented label="View" [hideLabel]="true">
            @for (view of ['All', 'Action needed', 'Trash']; track view) {
              <button [uiSegment]="previewView() === view" (click)="previewView.set(view)">
                {{ view }}
              </button>
            }
          </ui-segmented>
          <ui-search-field
            label="Search file names"
            placeholder="Search…"
            [(value)]="previewQuery"
          />
          <ui-filter-menu>
            <ui-choice-group
              label="Uploaded by"
              [choices]="previewPeople"
              [(value)]="previewPerson"
            />
          </ui-filter-menu>
          @if (previewPerson() !== 'all') {
            <ui-filter-chip chips [label]="previewPerson()" (remove)="previewPerson.set('all')" />
          }
        </ui-filter-bar>
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Button</h2>
        <div class="flex flex-wrap items-center gap-4">
          <button uiButton type="button">Primary</button>
          <button uiButton="accent" type="button">Accent</button>
          <button uiButton="secondary" type="button">Secondary</button>
          <button uiButton="text" type="button">Text</button>
          <button uiButton type="button" disabled>Disabled</button>
          <a uiButton="secondary" href="#">Link</a>
        </div>
        <div class="flex flex-wrap items-center gap-4">
          <button uiButton="danger" type="button">Remove</button>
          <button uiButton="secondary" size="small" type="button">Resend</button>
          <button uiButton="danger-text" size="small" type="button">Revoke</button>
          <button uiButton="danger-secondary" size="small" type="button">Delete for good</button>
          <button uiButton size="small" type="button" disabled>Disabled</button>
        </div>
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Form field</h2>
        <div class="grid gap-8 sm:grid-cols-2">
          <ui-form-field label="Email" hint="We send the sign-in link here.">
            <input uiInput type="email" placeholder="anna@example.com" />
          </ui-form-field>
          <ui-form-field label="Email" error="Enter a valid email address.">
            <input uiInput type="email" value="anna@example" />
          </ui-form-field>
          <ui-form-field label="Password">
            <a uiFieldAction href="#" class="text-sm font-semibold text-accent">Forgot it?</a>
            <input uiInput type="password" value="correct horse" />
          </ui-form-field>
          <ui-form-field label="Disabled">
            <input uiInput value="Read only" disabled />
          </ui-form-field>
          <ui-form-field label="Invoice date" hint="Digits only, such as 16112026">
            <ui-date-input
              label="Invoice date"
              marked="2026-11-15"
              markedLabel="The document arrived"
            >
              <input uiInput value="14.11.2026" />
            </ui-date-input>
          </ui-form-field>
          <ui-form-field label="Role" hint="May invite and remove members.">
            <select uiSelect>
              <option>Owner</option>
              <option selected>Administrator</option>
              <option>Accountant</option>
              <option>Read-only</option>
            </select>
          </ui-form-field>
          <ui-form-field label="Role" error="Choose a role.">
            <select uiSelect>
              <option value="">Choose…</option>
            </select>
          </ui-form-field>
        </div>
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Segmented</h2>
        <ui-segmented label="Area">
          @for (area of segments; track area) {
            <button [uiSegment]="segment() === area" (click)="segment.set(area)">{{ area }}</button>
          }
        </ui-segmented>
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Alert</h2>
        <ui-alert tone="info">We have sent you an email with a link.</ui-alert>
        <ui-alert tone="attention">Three invoices need a check.</ui-alert>
        <ui-alert>Email or password is wrong.</ui-alert>
        <ui-alert tone="success">The invitation is on its way.</ui-alert>
        <ui-alert tone="success">
          “Newsletter.pdf” is in the trash.
          <button data-alert-action uiButton="on-success" size="small" type="button">Undo</button>
          <button
            data-alert-action
            uiButton="on-success-icon"
            size="small"
            type="button"
            aria-label="Close"
          >
            <ui-icon name="close" [size]="16" />
          </button>
        </ui-alert>
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Dialog</h2>
        <div class="flex flex-wrap items-center gap-4">
          <button uiButton="danger" type="button" (click)="confirmRemove()">Remove</button>
          <button uiButton type="button" (click)="confirmRelease()">Release</button>
          <span class="text-sm text-muted">Last answer: {{ answer() }}</span>
        </div>
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Menu</h2>
        <div class="flex flex-wrap items-center justify-between gap-4">
          <button uiButton="secondary" size="small" type="button" [uiMenuTrigger]="rowMenu">
            Actions
          </button>
          <ui-menu #rowMenu="ngMenu" (itemSelected)="picked.set($event)">
            <button uiMenuItem type="button" value="Resend">Resend invitation</button>
            <button uiMenuItem type="button" value="Copy">Copy link</button>
            <button uiMenuItem type="button" value="Disabled" [disabled]="true">Change role</button>
          </ui-menu>
          <span class="text-sm text-muted">Last pick: {{ picked() }}</span>
          <button uiButton="secondary" size="small" type="button" [uiMenuTrigger]="accountMenu">
            Account
          </button>
          <ui-menu #accountMenu="ngMenu" edge="end" (itemSelected)="picked.set($event)">
            <button uiMenuItem type="button" value="Account">My account</button>
            <button uiMenuItem type="button" value="Security">Password and security</button>
            <hr uiMenuSeparator />
            <button uiMenuItem type="button" value="Sign out">Sign out</button>
          </ui-menu>
        </div>
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Tooltip</h2>
        <div class="flex items-start gap-12">
          <nav class="flex flex-col gap-1" aria-label="Collapsed sidebar">
            @for (link of ['Overview', 'Members', 'Audit log']; track link) {
              <a
                href="#"
                [attr.aria-label]="link"
                [uiTooltip]="link"
                tooltipSide="end"
                class="flex size-10 items-center justify-center rounded-sm text-muted hover:bg-subtle"
              >
                <ui-icon name="overview" [size]="16" />
              </a>
            }
          </nav>
          <button uiButton="icon" size="small" type="button" aria-label="Help" uiTooltip="Help">
            <ui-icon name="info" [size]="16" />
          </button>
          <button uiButton="secondary" size="small" type="button" uiTooltip="">No tooltip</button>
        </div>
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Status</h2>
        <div class="flex flex-wrap gap-2">
          <ui-status shape="ring">Received</ui-status>
          <ui-status tone="attention">Check</ui-status>
          <ui-status tone="info">Checked</ui-status>
          <ui-status tone="success">Released</ui-status>
          <ui-status>Exported</ui-status>
          <ui-status tone="quiet">Discarded</ui-status>
        </div>
        <div class="flex flex-wrap gap-2">
          <ui-status shape="ring">Open</ui-status>
          <ui-status tone="attention">Partly paid</ui-status>
          <ui-status tone="success">Paid</ui-status>
          <ui-status tone="danger">Paid twice</ui-status>
        </div>
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Card</h2>
        <ui-card class="max-w-md">
          <form class="flex flex-col gap-6">
            <h3 uiHeading="section">
              Sign in
              <mark uiMarker>without the hassle.</mark>
            </h3>
            <ui-form-field label="Email">
              <input uiInput type="email" />
            </ui-form-field>
            <button uiButton type="submit">Sign in</button>
          </form>
        </ui-card>
      </section>
    </main>
  `,
})
export class UiPreview {
  protected readonly previewView = signal('All');
  protected readonly previewQuery = signal('');
  protected readonly previewPerson = signal('all');
  protected readonly previewPeople = [
    { value: 'all', label: 'Everyone' },
    { value: 'Anna Neumann', label: 'Anna Neumann' },
    { value: 'Tobias Weber', label: 'Tobias Weber' },
  ];
  protected readonly icons = Object.keys(ICONS) as IconName[];
  private readonly dialogs = inject(UiDialogs);
  protected readonly answer = signal('none');
  protected readonly picked = signal<string | undefined>('none');
  protected readonly segments = ['All', 'Members', 'Invitations'];
  protected readonly segment = signal('All');

  protected async confirmRemove(): Promise<void> {
    const removed = await this.dialogs.confirm({
      title: 'Remove Lea Koch?',
      text: 'Lea Koch loses access to Muster GmbH at once.',
      action: 'Remove',
    });
    this.answer.set(removed ? 'Remove' : 'Cancel');
  }

  protected async confirmRelease(): Promise<void> {
    const released = await this.dialogs.confirm({
      title: 'Release 12 invoices?',
      text: 'Released invoices go to DATEV with the next export and cannot be changed afterwards.',
      action: 'Release',
      tone: 'consequential',
    });
    this.answer.set(released ? 'Release' : 'Cancel');
  }
}
