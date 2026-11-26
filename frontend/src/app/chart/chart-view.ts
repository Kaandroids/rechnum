import { Dialog } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  effect,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom, Observable } from 'rxjs';
import { ChartAccount, ChartsService, OrganizationChart, SettingsService } from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { Organizations } from '../organization/organizations';
import {
  ROUND_OVERLAY_PANE,
  UiAlert,
  UiButton,
  UiDialogs,
  UiHeading,
  UiIcon,
  UiInput,
  UiMenu,
  UiMenuItem,
  UiMenuSeparator,
  UiMenuTrigger,
  UiToast,
} from '../ui';
import { AccountDialog, AccountDialogData, AccountTextsGiven } from './account-dialog';
import { CATEGORIES, categoryInvoices, categoryLabel, standardName } from './chart-format';
import { copyFailure } from './charts';
import { CopyNameDialog, CopyNameData } from './copy-name-dialog';

type Filter = 'ALL' | (typeof CATEGORIES)[number] | 'CHANGED_OR_OWN';

/**
 * One chart of accounts (#457, design canvas version 182): a standard of rechnum, read only, or one of the
 * organization's copies, which owners and admins adapt. Its accounts searched and filtered; an account opens under its
 * line with what the analysis reads of it.
 */
@Component({
  selector: 'app-chart-view',
  imports: [
    RouterLink,
    UiAlert,
    UiButton,
    UiHeading,
    UiIcon,
    UiInput,
    UiMenu,
    UiMenuItem,
    UiMenuSeparator,
    UiMenuTrigger,
    UiToast,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5' },
  template: `
    <nav aria-label="Path" i18n-aria-label class="text-sm text-muted">
      <a routerLink="/charts" class="font-bold text-accent underline" i18n>Charts of accounts</a>
      / <span class="wrap-anywhere">{{ title() }}</span>
    </nav>
    @if (failed()) {
      <div class="flex flex-col items-start gap-3">
        <ui-alert class="max-w-2xl">{{ failed() }}</ui-alert>
        <button uiButton="secondary" type="button" (click)="load()" i18n>Try again</button>
      </div>
    } @else if (accounts(); as accounts) {
      <div class="flex flex-wrap items-end gap-4">
        <div class="flex min-w-0 flex-[1_1_26rem] flex-col gap-2">
          <h1 id="chart-heading" uiHeading tabindex="-1" class="outline-none wrap-anywhere">
            {{ title() }}
          </h1>
          <p class="max-w-2xl text-muted">{{ lead() }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          @if (canEdit() && !inUse()) {
            <button id="use-chart" uiButton="secondary" type="button" (click)="use()" i18n>
              Use as chart of accounts
            </button>
          }
          @if (canEdit() && !copyId()) {
            <button uiButton="secondary" type="button" (click)="copyChart()" i18n>Copy</button>
          }
          @if (editable()) {
            <button id="add-account" uiButton="secondary" type="button" (click)="addAccount()">
              <ui-icon name="add" [size]="16" />
              <ng-container i18n>Add an account</ng-container>
            </button>
            <button
              id="copy-actions"
              uiButton="icon"
              type="button"
              class="border border-line bg-surface"
              [attr.aria-label]="copyActionsLabel()"
              [uiMenuTrigger]="copyActions"
            >
              <ui-icon name="more" />
            </button>
            <ui-menu #copyActions="ngMenu" edge="end" (itemSelected)="actOnCopy($event)">
              <button uiMenuItem type="button" value="rename" i18n>Rename</button>
              <button uiMenuItem type="button" value="copy" i18n>Copy</button>
              @if (!inUse()) {
                <hr uiMenuSeparator />
                <button uiMenuItem type="button" value="delete" class="text-danger!" i18n>
                  Delete
                </button>
              }
            </ui-menu>
          }
        </div>
      </div>
      @if (!copyId()) {
        <p
          role="note"
          class="max-w-3xl rounded-lg border border-subtle bg-ground px-4 py-3 text-sm"
          i18n
        >
          The standard of rechnum cannot be changed. It is updated with rechnum's corrections. Copy
          it to adapt accounts or add your own.
        </p>
      } @else if (inUse() && editable()) {
        <p class="max-w-3xl text-sm text-muted" i18n>The chart in use cannot be deleted.</p>
      }
      <div class="flex flex-wrap items-center gap-2.5">
        <input
          uiInput
          type="search"
          class="max-w-90 flex-[1_1_16rem]"
          aria-label="Search accounts"
          i18n-aria-label
          placeholder="Number or name"
          i18n-placeholder
          [value]="query()"
          (input)="query.set($any($event.target).value)"
        />
        <div role="group" aria-label="Category" i18n-aria-label class="flex flex-wrap gap-1.5">
          @for (filter of filters(); track filter.value) {
            <button
              type="button"
              class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-bold"
              [class.border-ink]="selected() === filter.value"
              [class.bg-ink]="selected() === filter.value"
              [class.text-white]="selected() === filter.value"
              [class.border-line]="selected() !== filter.value"
              [class.bg-surface]="selected() !== filter.value"
              [attr.aria-pressed]="selected() === filter.value"
              (click)="selected.set(filter.value)"
            >
              {{ filter.label }}
              <span class="font-mono text-xs opacity-80">{{ filter.count }}</span>
            </button>
          }
        </div>
      </div>
      <ul
        class="flex flex-col rounded-lg border border-subtle"
        aria-label="Accounts"
        i18n-aria-label
      >
        @for (account of shown(); track account.number) {
          <li
            class="border-t border-subtle first:border-t-0"
            [class.bg-ground]="open() === account.number"
          >
            <div class="flex items-center gap-3 px-4 py-2.5">
              <button
                type="button"
                class="flex min-w-0 flex-1 cursor-pointer items-baseline gap-3 text-left hover:underline"
                [attr.aria-expanded]="open() === account.number"
                [attr.aria-controls]="'account-' + account.number"
                [attr.data-account]="account.number"
                (click)="toggle(account.number)"
              >
                <span class="w-12 shrink-0 font-mono text-sm">{{ account.number }}</span>
                <span
                  class="min-w-0 flex-1 text-sm font-semibold wrap-anywhere"
                  [class.text-muted]="account.unused"
                  [class.line-through]="account.unused"
                  >{{ account.name }}</span
                >
                <span class="hidden w-40 shrink-0 text-sm text-muted md:inline">{{
                  categoryLabel(account.category)
                }}</span>
              </button>
              <span class="flex shrink-0 flex-wrap justify-end gap-1.5 md:w-52">
                @if (account.automatic) {
                  <span
                    class="rounded-full border border-line bg-ground px-2 py-0.5 text-xs font-bold"
                    i18n
                    >Automatic</span
                  >
                }
                @if (account.changed) {
                  <span
                    class="rounded-full border border-info-line bg-info-surface px-2 py-0.5 text-xs font-bold text-info-ink"
                    i18n
                    >Changed</span
                  >
                }
                @if (account.own) {
                  <span
                    class="rounded-full border border-success-line bg-success-surface px-2 py-0.5 text-xs font-bold text-success-ink"
                    i18n
                    >Own account</span
                  >
                }
                @if (account.unused) {
                  <span
                    class="rounded-full border border-line bg-subtle px-2 py-0.5 text-xs font-bold text-muted"
                    i18n
                    >Not used</span
                  >
                }
              </span>
              @if (editable()) {
                <button
                  uiButton="icon"
                  size="small"
                  type="button"
                  class="shrink-0"
                  [attr.id]="'account-actions-' + account.number"
                  [attr.aria-label]="actionsLabel(account)"
                  [uiMenuTrigger]="actions"
                >
                  <ui-icon name="more" />
                </button>
                <ui-menu #actions="ngMenu" edge="end" (itemSelected)="act(account, $event)">
                  <button uiMenuItem type="button" value="edit" i18n>Edit</button>
                  <button uiMenuItem type="button" value="unused">
                    @if (account.unused) {
                      <ng-container i18n>Use again</ng-container>
                    } @else {
                      <ng-container i18n>Do not use</ng-container>
                    }
                  </button>
                  @if (account.changed) {
                    <button uiMenuItem type="button" value="reset" i18n>
                      Back to the standard
                    </button>
                  }
                  @if (account.own) {
                    <hr uiMenuSeparator />
                    <button uiMenuItem type="button" value="remove" class="text-danger!" i18n>
                      Remove
                    </button>
                  }
                </ui-menu>
              }
            </div>
            @if (open() === account.number) {
              <!-- Opened under its line: what the analysis reads of the account to find it. -->
              <div
                [id]="'account-' + account.number"
                class="grid gap-4 px-4 pt-1 pb-4 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]"
              >
                <dl class="flex min-w-0 flex-col gap-3">
                  <div>
                    <dt class="font-mono text-xs tracking-wide text-muted uppercase" i18n>
                      What the account is for
                    </dt>
                    <dd class="text-sm wrap-anywhere">{{ account.description }}</dd>
                  </div>
                  <div>
                    <dt class="font-mono text-xs tracking-wide text-muted uppercase" i18n>
                      Fits for
                    </dt>
                    <dd class="text-sm wrap-anywhere">{{ examples(account.fitsFor) }}</dd>
                  </div>
                  <div>
                    <dt class="font-mono text-xs tracking-wide text-muted uppercase" i18n>
                      Does not fit for
                    </dt>
                    <dd class="text-sm wrap-anywhere">{{ examples(account.notFor) }}</dd>
                  </div>
                </dl>
                <dl class="flex min-w-0 flex-col gap-3">
                  <div>
                    <dt class="font-mono text-xs tracking-wide text-muted uppercase" i18n>
                      Category
                    </dt>
                    <dd class="text-sm">
                      {{ categoryLabel(account.category) }} ·
                      {{ categoryInvoices(account.category) }}
                    </dd>
                  </div>
                  <div>
                    <dt class="font-mono text-xs tracking-wide text-muted uppercase" i18n>
                      Automatic account
                    </dt>
                    <dd class="text-sm">
                      @if (account.automatic) {
                        <ng-container i18n
                          >Yes: the VAT is in the account, no booking key.</ng-container
                        >
                      } @else {
                        <ng-container i18n>No: booking key by the invoice's tax case.</ng-container>
                      }
                    </dd>
                  </div>
                  <div>
                    <dt class="font-mono text-xs tracking-wide text-muted uppercase" i18n>
                      Origin
                    </dt>
                    <dd class="text-sm">{{ origin(account) }}</dd>
                  </div>
                  @if (editable()) {
                    <div>
                      <button
                        uiButton="secondary"
                        size="small"
                        type="button"
                        [attr.aria-label]="editLabel(account)"
                        (click)="edit(account)"
                        i18n
                      >
                        Edit
                      </button>
                    </div>
                  }
                </dl>
              </div>
            }
          </li>
        } @empty {
          <li class="px-4 py-5 text-sm text-muted" i18n>No account fits this search.</li>
        }
      </ul>
      <p class="text-sm text-muted">{{ countLine() }}</p>
    } @else {
      <div
        role="status"
        aria-busy="true"
        class="flex flex-col gap-3 rounded-lg border border-subtle p-6"
      >
        <span class="h-3 w-2/5 rounded-full bg-subtle"></span>
        <span class="h-3 w-3/5 rounded-full bg-subtle"></span>
        <p class="text-sm text-muted" i18n>Loading the chart of accounts…</p>
      </div>
    }
    <ui-toast />
  `,
})
export class ChartView {
  private readonly api = inject(ChartsService);
  private readonly settings = inject(SettingsService);
  private readonly organizations = inject(Organizations);
  private readonly dialog = inject(Dialog);
  private readonly dialogs = inject(UiDialogs);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toast = viewChild.required(UiToast);

  /** A standard, by its route. */
  readonly chart = input<string>();
  /** One of the organization's copies, by its route. */
  readonly id = input<string>();

  protected readonly copyId = computed(() => this.id() ?? null);
  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  protected readonly editable = computed(() => this.canEdit() && !!this.copyId());
  protected readonly accounts = signal<ChartAccount[] | null>(null);
  protected readonly copyName = signal<string | null>(null);
  protected readonly copyStandard = signal<string | null>(null);
  protected readonly chartInUse = signal<OrganizationChart | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly query = signal('');
  protected readonly selected = signal<Filter>('ALL');
  protected readonly open = signal<string | null>(null);
  protected readonly categoryLabel = categoryLabel;
  protected readonly categoryInvoices = categoryInvoices;

  protected readonly title = computed(() =>
    this.copyId() ? (this.copyName() ?? '') : standardName(this.chart() ?? ''),
  );
  protected readonly inUse = computed(() => {
    const inUse = this.chartInUse();
    return this.copyId() ? inUse?.copy?.id === this.copyId() : inUse?.chart === this.chart();
  });
  protected readonly lead = computed(() =>
    !this.copyId()
      ? this.inUse()
        ? $localize`Standard of rechnum. Your company uses it: the analysis proposes accounts from this list.`
        : $localize`Standard of rechnum. Your company uses another chart of accounts.`
      : this.inUse()
        ? $localize`Your copy of ${standardName(this.copyStandard() ?? '')}:chart:. Your company uses it: what you change here holds for invoices assigned afterwards.`
        : $localize`Your copy of ${standardName(this.copyStandard() ?? '')}:chart:. Your company does not use it; changes count once you use it.`,
  );
  protected readonly filters = computed(() => {
    const accounts = this.accounts() ?? [];
    const filters: { value: Filter; label: string }[] = [
      { value: 'ALL', label: $localize`All` },
      ...CATEGORIES.map((code) => ({ value: code, label: categoryLabel(code) })),
      ...(this.copyId()
        ? [{ value: 'CHANGED_OR_OWN' as const, label: $localize`Changed or own` }]
        : []),
    ];
    return filters.map((filter) => ({
      ...filter,
      count: accounts.filter((account) => matches(account, filter.value)).length,
    }));
  });
  protected readonly shown = computed(() => {
    const query = this.query().trim().toLowerCase();
    return (this.accounts() ?? []).filter(
      (account) =>
        matches(account, this.selected()) &&
        (!query || account.number.startsWith(query) || account.name.toLowerCase().includes(query)),
    );
  });
  protected readonly countLine = computed(() => {
    const accounts = this.accounts() ?? [];
    return $localize`${this.shown().length}:shown: of ${accounts.length}:all: accounts`;
  });

  constructor() {
    // By the route's chart: going from one copy to another keeps the page and loads the other.
    effect(() => {
      this.id();
      this.chart();
      untracked(() => void this.load());
    });
  }

  // Counts the loads: an answer for an earlier chart is not shown over a later one.
  private version = 0;

  protected async load(): Promise<void> {
    const version = ++this.version;
    const outdated = () => this.destroyRef.destroyed || version !== this.version;
    this.failed.set(null);
    this.accounts.set(null);
    this.open.set(null);
    const copyId = this.id();
    try {
      if (copyId) {
        const [charts, accounts, inUse] = await Promise.all([
          firstValueFrom(this.api.listCharts()),
          firstValueFrom(this.api.readCopyAccounts(copyId)),
          firstValueFrom(this.settings.readChart()),
        ]);
        const copy = charts.copies.find((each) => each.id === copyId);
        if (outdated()) {
          return;
        }
        this.copyName.set(copy?.name ?? null);
        this.copyStandard.set(copy?.standard ?? null);
        this.chartInUse.set(inUse);
        this.accounts.set(accounts);
      } else {
        const [accounts, inUse] = await Promise.all([
          firstValueFrom(this.api.readStandardAccounts(this.chart() as 'SKR03')),
          firstValueFrom(this.settings.readChart()),
        ]);
        if (outdated()) {
          return;
        }
        this.chartInUse.set(inUse);
        this.accounts.set(accounts);
      }
    } catch (error) {
      if (outdated()) {
        return;
      }
      const failure = apiFailure(error);
      this.failed.set(
        failure.kind === 'rejected' && failure.status === 404
          ? $localize`This chart of accounts does not exist, or it was deleted.`
          : $localize`The chart of accounts could not be loaded. Please try again in a few minutes.`,
      );
    }
  }

  protected toggle(number: string): void {
    this.open.update((open) => (open === number ? null : number));
  }

  protected examples(examples: string[]): string {
    return examples.length ? examples.join(', ') : '–';
  }

  protected origin(account: ChartAccount): string {
    return account.own
      ? $localize`Account of your own`
      : account.changed
        ? $localize`From the standard, changed by you`
        : $localize`From the standard ${standardName(this.copyStandard() ?? this.chart() ?? '')}:chart:`;
  }

  protected actionsLabel(account: ChartAccount): string {
    return $localize`Actions: ${account.number}:number: ${account.name}:name:`;
  }

  protected editLabel(account: ChartAccount): string {
    return $localize`Edit: ${account.number}:number: ${account.name}:name:`;
  }

  protected copyActionsLabel(): string {
    return $localize`More actions: ${this.title()}:chart:`;
  }

  /** Uses this chart: the analysis proposes accounts from it. */
  protected async use(): Promise<void> {
    try {
      const inUse = await firstValueFrom(
        this.settings.changeChart(
          this.copyId() ? { copy: this.copyId() } : { chart: this.chart() as 'SKR03' },
        ),
      );
      if (this.destroyRef.destroyed) {
        return;
      }
      this.chartInUse.set(inUse);
      this.toast().say(
        $localize`${this.title()}:chart: is in use now. The analysis proposes accounts from this chart of accounts.`,
      );
    } catch (error) {
      this.toast().say(failureText(error));
    }
  }

  protected copyChart(): void {
    const of = this.title();
    this.openName({
      mode: 'copy',
      of,
      name: $localize`${of}:chart: – copy`,
      save: async (name) => {
        try {
          const copy = await firstValueFrom(
            this.api.copyChart(
              this.copyId()
                ? { fromCopy: this.copyId(), name }
                : { fromStandard: this.chart() as 'SKR03', name },
            ),
          );
          void this.router.navigate(['/charts/copies', copy.id]);
          return true;
        } catch (error) {
          return copyFailure(error);
        }
      },
    });
  }

  protected actOnCopy(action: string): void {
    if (action === 'rename') {
      this.openName({
        mode: 'rename',
        of: this.title(),
        name: this.title(),
        save: async (name) => {
          try {
            const copy = await firstValueFrom(this.api.renameCopy(this.copyId()!, { name }));
            this.copyName.set(copy.name);
            return true;
          } catch (error) {
            return copyFailure(error);
          }
        },
      });
    } else if (action === 'copy') {
      this.copyChart();
    } else if (action === 'delete') {
      void this.deleteCopy();
    }
  }

  private async deleteCopy(): Promise<void> {
    const removing = await this.dialogs.confirm({
      title: $localize`Delete „${this.title()}:chart:“?`,
      text: $localize`Your changes and own accounts in it are lost. Invoices assigned already keep their accounts.`,
      action: $localize`Delete`,
    });
    if (!removing || this.destroyRef.destroyed) {
      return;
    }
    try {
      await firstValueFrom(this.api.deleteCopy(this.copyId()!));
      void this.router.navigate(['/charts']);
    } catch (error) {
      this.toast().say(failureText(error));
    }
  }

  protected act(account: ChartAccount, action: string): void {
    if (action === 'edit') {
      this.edit(account);
    } else if (action === 'unused') {
      void this.change(
        () => this.api.useAccount(this.copyId()!, account.number, { unused: !account.unused }),
        account.unused
          ? $localize`${account.number}:number: is proposed again.`
          : $localize`${account.number}:number: is no longer proposed.`,
      );
    } else if (action === 'reset') {
      void this.change(
        () => this.api.resetAccount(this.copyId()!, account.number),
        $localize`${account.number}:number: is as the standard again.`,
      );
    } else if (action === 'remove') {
      void this.remove(account);
    }
  }

  protected edit(account: ChartAccount): void {
    this.openAccount(account);
  }

  protected addAccount(): void {
    this.openAccount(null);
  }

  private async remove(account: ChartAccount): Promise<void> {
    const removing = await this.dialogs.confirm({
      title: $localize`Remove account ${account.number}:number:?`,
      text: $localize`The analysis no longer proposes it. Invoices that use it keep it as it is.`,
      action: $localize`Remove`,
    });
    if (!removing || this.destroyRef.destroyed) {
      return;
    }
    try {
      await firstValueFrom(this.api.removeAccount(this.copyId()!, account.number));
      this.accounts.update((accounts) =>
        (accounts ?? []).filter((each) => each.number !== account.number),
      );
      this.toast().say($localize`${account.number}:number: is removed.`);
    } catch (error) {
      this.toast().say(failureText(error));
    }
  }

  // Sends a change of an account; the answer is the account as the copy reads it now.
  private async change(send: () => Observable<ChartAccount>, said: string): Promise<void> {
    try {
      const account = await firstValueFrom(send());
      if (this.destroyRef.destroyed) {
        return;
      }
      this.replace(account);
      this.toast().say(said);
    } catch (error) {
      this.toast().say(failureText(error));
    }
  }

  private replace(account: ChartAccount): void {
    this.accounts.update((accounts) => {
      const others = (accounts ?? []).filter((each) => each.number !== account.number);
      return [...others, account].sort((a, b) => a.number.localeCompare(b.number));
    });
  }

  private openName(data: CopyNameData): void {
    this.dialog.open(CopyNameDialog, {
      data,
      ariaModal: true,
      ariaLabelledBy: 'copy-name-dialog-title',
      autoFocus: '[data-initial-focus]',
      restoreFocus: true,
      backdropClass: 'bg-ink/45',
      panelClass: ROUND_OVERLAY_PANE,
      maxWidth: 'none',
    });
  }

  private openAccount(account: ChartAccount | null): void {
    const data: AccountDialogData = {
      account,
      chart: this.title(),
      save: async (texts: AccountTextsGiven) => {
        try {
          const saved = await firstValueFrom(
            account
              ? this.api.changeAccount(this.copyId()!, account.number, {
                  name: texts.name,
                  category: texts.category,
                  description: texts.description,
                  fitsFor: texts.fitsFor,
                  notFor: texts.notFor,
                })
              : this.api.addAccount(this.copyId()!, texts),
          );
          if (!this.destroyRef.destroyed) {
            this.replace(saved);
            this.open.set(saved.number);
            this.toast().say(
              account
                ? $localize`Saved. The analysis reads ${saved.number}:number: anew.`
                : $localize`${saved.number}:number: is added.`,
            );
          }
          return true;
        } catch (error) {
          const failure = apiFailure(error);
          return failure.kind === 'rejected' && failure.status === 409
            ? $localize`This copy has this account number already.`
            : failureText(error);
        }
      },
    };
    this.dialog.open(AccountDialog, {
      data,
      ariaModal: true,
      ariaLabelledBy: 'account-dialog-title',
      autoFocus: '[data-initial-focus]',
      restoreFocus: true,
      backdropClass: 'bg-ink/45',
      panelClass: ROUND_OVERLAY_PANE,
      maxWidth: 'none',
    });
  }
}

function matches(account: ChartAccount, filter: Filter): boolean {
  return filter === 'ALL'
    ? true
    : filter === 'CHANGED_OR_OWN'
      ? account.changed || account.own
      : account.category === filter;
}

function failureText(error: unknown): string {
  const failure = apiFailure(error);
  if (failure.kind === 'rejected' && failure.status === 403) {
    return $localize`You may no longer change the charts of accounts of this organization.`;
  }
  if (failure.kind === 'rejected' && failure.status === 409) {
    return $localize`The chart in use cannot be deleted.`;
  }
  if (failure.kind === 'rate-limited') {
    return apiFailureMessage(failure);
  }
  return $localize`The change could not be saved. Please try again in a few minutes.`;
}
