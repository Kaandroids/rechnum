import {
  DATE_PIPE_DEFAULT_OPTIONS,
  DatePipe,
  DOCUMENT,
  formatDate,
  NgTemplateOutlet,
} from '@angular/common';
import { HttpResponse, HttpStatusCode } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  Injector,
  LOCALE_ID,
  signal,
} from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';
import {
  AuditLogCheck,
  AuditLogEntry,
  AuditLogService,
  Member,
  MembersService,
  Person,
} from '../api';
import { apiFailure, apiFailureMessage } from '../auth/api-failure';
import { saveDownload } from '../download';
import { avatarLetters, displayName } from '../auth/person';
import {
  Choice,
  UiAlert,
  UiButton,
  UiChoiceGroup,
  UiFilterBar,
  UiFilterChip,
  UiFilterMenu,
  UiHeading,
  UiIcon,
  UiSegment,
  UiSegmented,
} from '../ui';
import { FOCUS_OUTLINE_INSET } from '../ui/focus';
import { openInvoiceWindow } from '../invoice/invoice-window';
import {
  aboutValues,
  bookkeepingSentence,
  bundleSteps,
  bySystem,
  Line,
  lines,
  Sentence,
  statements,
  weighty,
} from './audit-entries';
import { Organizations } from './organizations';
import { roleLabel } from './roles';

/** The parts of the log, as tabs; each is one or more areas, the part of an action before the dot. */
type Area = 'document' | 'invoice' | 'chart' | 'settings' | 'members';
type Period = 'last-30-days' | 'this-year' | 'all';

const AREAS: readonly Area[] = ['document', 'invoice', 'chart', 'settings', 'members'];
const AREA_PREFIXES: Record<Area, string> = {
  document: 'document',
  invoice: 'invoice',
  chart: 'chart',
  settings: 'organization,analysis,audit_log',
  members: 'member,invitation',
};
const PAGE_SIZE = 50;
// The choice of every person in the filter.
const ANYONE = 'anyone';

/** A value an entry recorded, as the details show it; null where it had none. */
interface Change {
  field: string;
  before: string | null;
  after: string | null;
}

/** The id of the invitation a member joined through says nothing to a reader; it has its own entries. */
// The changed fields of a settings entry have a line of their own above the table (ADR 0051).
const HIDDEN_FIELDS = new Set(['invitation', 'fields']);

/**
 * The order the details list the values in. The database keeps them ordered by the length of their
 * names, which reads as no order at all; values this client does not know follow, by name.
 */
const FIELD_ORDER = [
  'average',
  'minimum',
  'vatId',
  'taxNumber',
  'chart',
  'standard',
  'linesOfBusiness',
  'main',
  'email',
  'name',
  'street',
  'postcode',
  'city',
  'headOffice',
  'role',
  'expiresAt',
  'invitedBy',
  'area',
  'actor',
  'from',
  'until',
  'entries',
  'head',
];

/** A day of entries, as the list shows them. */
interface Day {
  label: string;
  count: string;
  lines: Line[];
}

/**
 * Every change to the organization, who made it and when (#191). Entries cannot be changed or
 * deleted (GoBD, ADR 0016); owners and admins read them (ADR 0024), check their chain (ADR 0027)
 * and export them for an audit (ADR 0028).
 */
@Component({
  selector: 'app-audit-log',
  imports: [
    DatePipe,
    NgTemplateOutlet,
    UiAlert,
    UiButton,
    UiChoiceGroup,
    UiFilterBar,
    UiFilterChip,
    UiFilterMenu,
    UiHeading,
    UiIcon,
    UiSegment,
    UiSegmented,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-7' },
  template: `
    @if (!allowed()) {
      <div class="flex max-w-2xl flex-col gap-2">
        <h1 uiHeading i18n>Audit log</h1>
        <p class="text-muted" i18n>Only owners and administrators read the audit log.</p>
      </div>
    } @else {
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="flex max-w-2xl min-w-0 flex-1 basis-80 flex-col gap-2">
          <h1 uiHeading i18n>Audit log</h1>
          <p class="text-muted" i18n>
            Who changed what in {{ organizations.current()?.name }}, and when. Entries cannot be
            changed or deleted.
          </p>
        </div>
        <div class="flex max-w-xs shrink-0 flex-col items-start gap-1.5 sm:items-end">
          <div class="flex flex-wrap gap-2">
            <button
              uiButton="secondary"
              type="button"
              [attr.aria-disabled]="checking() || null"
              (click)="runCheck()"
              i18n
            >
              Check the chain
            </button>
            <button
              uiButton="primary"
              type="button"
              [attr.aria-disabled]="exporting() || null"
              (click)="export()"
              i18n
            >
              Export
            </button>
          </div>
        </div>
      </div>
      <!-- There from the start, so what appears in it is read out. -->
      <div aria-live="polite" class="-mt-3 empty:hidden">
        @if (exporting()) {
          <p class="text-sm text-muted" i18n>Exporting…</p>
        } @else if (exportFailure(); as message) {
          <ui-alert>{{ message }}</ui-alert>
        }
      </div>

      <!-- One quiet line: a consistent chain is no proof that nothing changed (ADR 0027), so it gets
           no green band; a broken one is an alert. -->
      <div aria-live="polite" class="-mt-3">
        @switch (checking() ? 'checking' : checkState()) {
          @case ('checking') {
            <p class="text-sm text-muted" i18n>Checking the entries…</p>
          }
          @case ('consistent') {
            <p class="text-sm text-muted">
              <span aria-hidden="true" class="text-success-mark">✓</span>
              <ng-container i18n
                >Consistent: every entry up to no. {{ check()?.checkedUpTo }} matches its checksum
                and the entry before it. Checked on
                {{ check()?.checkedAt | date: 'medium' }}.</ng-container
              >
            </p>
          }
          @case ('empty') {
            <p class="text-sm text-muted" i18n>No entries to check yet.</p>
          }
          @case ('broken') {
            <ui-alert>
              <span class="font-extrabold" i18n
                >Entry no. {{ check()?.firstBroken }} does not match its checksum or the entry
                before it.</span
              >
              <ng-container i18n>
                An entry was changed or removed outside rechnum. Checked on
                {{ check()?.checkedAt | date: 'medium' }}.</ng-container
              >
            </ui-alert>
          }
          @case ('failed') {
            <ui-alert>{{ checkFailure() }}</ui-alert>
          }
          @default {
            <p class="text-sm text-muted" i18n>
              Check whether every entry still matches its checksum and the entry before it.
            </p>
          }
        }
      </div>

      <!-- The shared filter bar (#319, design canvas "Protokoll · Filterleiste"): the areas as
           views, person and period in the Filter panel. No search field: entries cannot be searched. -->
      <ui-filter-bar label="Filter the audit log" i18n-label>
        <ui-segmented label="Area" i18n-label [hideLabel]="true">
          <button [uiSegment]="area() === null" (click)="pickArea(null)" i18n>All</button>
          @for (each of areas; track each) {
            <button [uiSegment]="area() === each" (click)="pickArea(each)">
              {{ areaLabel(each) }}
            </button>
          }
        </ui-segmented>
        <ui-filter-menu class="ml-auto">
          <ui-choice-group
            label="Person"
            i18n-label
            [choices]="personChoices()"
            [value]="actor() ?? ANYONE"
            (valueChange)="pickActor($event)"
          />
          <ui-choice-group
            label="Period"
            i18n-label
            [choices]="periodChoices"
            [value]="period()"
            (valueChange)="pickPeriod($any($event))"
          />
        </ui-filter-menu>
        @for (chip of chips(); track chip.label) {
          <ui-filter-chip chips [label]="chip.label" (remove)="chip.remove()" />
        }
      </ui-filter-bar>

      <section
        id="entries"
        tabindex="-1"
        aria-labelledby="entries-heading"
        [class]="focusOutline"
        class="overflow-hidden rounded-lg border border-subtle bg-surface"
      >
        <h2 id="entries-heading" class="sr-only" i18n>Entries</h2>
        <!-- What a filter or a further page brought, for those who cannot see the list change. -->
        <p role="status" class="sr-only">{{ listStatus() }}</p>
        @if (failed()) {
          <div class="flex flex-col items-start gap-3 p-8">
            <ui-alert class="self-stretch">{{ failureMessage() }}</ui-alert>
            <button
              uiButton="secondary"
              size="small"
              type="button"
              [attr.aria-disabled]="loading() || null"
              (click)="retry()"
              i18n
            >
              Try again
            </button>
          </div>
        } @else if (days(); as days) {
          @if (days.length === 0) {
            <div
              id="entries-empty"
              tabindex="-1"
              class="flex flex-col items-start gap-2 p-6 outline-none sm:p-8"
            >
              <p class="font-extrabold" i18n>No entries found</p>
              <p class="text-sm text-muted" i18n>No entries for this selection.</p>
              @if (filtered()) {
                <button
                  uiButton="secondary"
                  size="small"
                  type="button"
                  class="mt-2"
                  (click)="resetFilters()"
                  i18n
                >
                  Reset filters
                </button>
              }
            </div>
          }
          @for (day of days; track day.label) {
            <div>
              <h3
                class="flex items-baseline gap-2 border-t border-subtle bg-ground px-4 py-3 text-sm font-bold first:border-t-0 sm:px-8"
              >
                {{ day.label }}
                <span class="font-normal text-muted">{{ day.count }}</span>
              </h3>
              <ol>
                @for (
                  line of day.lines;
                  track line.kind === 'entry' ? line.entry.position : line.key
                ) {
                  @if (line.kind === 'entry') {
                    <ng-container *ngTemplateOutlet="row; context: { $implicit: line.entry }" />
                  } @else {
                    <!-- Several documents taken in at once: one line, each entry kept inside it. -->
                    <li
                      [id]="line.key"
                      tabindex="-1"
                      class="border-t border-subtle px-4 py-3 sm:px-8"
                      [class]="focusOutline"
                    >
                      <div class="flex items-start gap-3">
                        <span class="w-12 shrink-0 pt-0.5 font-mono text-sm text-muted">{{
                          line.upload.occurredAt | date: 'shortTime'
                        }}</span>
                        <ng-container
                          *ngTemplateOutlet="avatar; context: { $implicit: line.upload }"
                        />
                        <div class="flex min-w-0 flex-1 flex-col gap-1">
                          <p class="leading-snug">
                            <span class="font-extrabold">{{ actorName(line.upload) }}</span>
                            {{ ' '
                            }}<ng-container i18n
                              >uploaded
                              <span class="font-bold">{{ uploads(line) }} documents</span
                              >.</ng-container
                            >
                            <span class="text-sm text-muted"> · {{ bundleMeta(line) }}</span>
                          </p>
                          <!-- None with the person filter on: rechnum's own steps are left out then. -->
                          @let steps = bundleSteps(line.entries);
                          @if (steps) {
                            <p class="text-sm text-muted">
                              <span class="font-bold text-ink">rechnum</span>
                              · {{ steps }}
                            </p>
                          }
                          <button
                            uiButton="text"
                            size="small"
                            type="button"
                            class="self-start"
                            [attr.aria-expanded]="unfolded().has(line.key)"
                            [attr.aria-controls]="
                              unfolded().has(line.key) ? 'within-' + line.key : null
                            "
                            (click)="unfold(line.key)"
                          >
                            @if (unfolded().has(line.key)) {
                              <ng-container i18n>Hide the single entries</ng-container>
                            } @else {
                              <ng-container i18n
                                >Show the {{ line.entries.length }} entries one by one</ng-container
                              >
                            }
                          </button>
                        </div>
                      </div>
                      @if (unfolded().has(line.key)) {
                        <ol [id]="'within-' + line.key" class="mt-2 sm:ml-22">
                          @for (entry of line.entries; track entry.position) {
                            <ng-container *ngTemplateOutlet="row; context: { $implicit: entry }" />
                          }
                        </ol>
                      }
                    </li>
                  }
                }
              </ol>
            </div>
          }
          <ng-template #avatar let-entry>
            @if (bySystem(entry)) {
              <!-- rechnum itself: a square, as no person is. -->
              <span
                aria-hidden="true"
                class="flex size-7 shrink-0 items-center justify-center rounded-md bg-ink text-surface"
                ><ui-icon name="check" [size]="14"
              /></span>
            } @else {
              <span
                aria-hidden="true"
                class="flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold"
                [class]="
                  hasAccount(entry)
                    ? 'bg-subtle'
                    : 'border border-dashed border-line-strong bg-surface text-muted'
                "
                >{{ letters(entry) }}</span
              >
            }
          </ng-template>
          <ng-template #row let-entry>
            @let said = sentence(entry);
            <li
              [id]="'entry-' + entry.position"
              tabindex="-1"
              class="border-t border-subtle px-4 py-3 sm:px-8"
              [class]="focusOutline"
              [class.shadow-[inset_3px_0_0_var(--color-attention-mark)]]="weighty(entry)"
            >
              <div class="flex items-start gap-3">
                <span class="w-12 shrink-0 pt-0.5 font-mono text-sm text-muted">{{
                  entry.occurredAt | date: 'shortTime'
                }}</span>
                <ng-container *ngTemplateOutlet="avatar; context: { $implicit: entry }" />
                <p [id]="'sentence-' + entry.position" class="min-w-0 flex-1 leading-snug">
                  <span class="font-extrabold">{{ actorName(entry) }}</span>
                  {{ ' ' }}{{ said.before }}<span class="font-bold">{{ said.subject }}</span
                  >{{ said.after }}
                  <span class="text-sm text-muted"> · {{ meta(entry) }}</span>
                </p>
                <button
                  uiButton="icon"
                  size="small"
                  type="button"
                  [attr.aria-expanded]="opened() === entry.position"
                  [attr.aria-controls]="
                    opened() === entry.position ? 'details-' + entry.position : null
                  "
                  [attr.aria-label]="detailsLabel(entry)"
                  [attr.aria-describedby]="'sentence-' + entry.position"
                  (click)="toggle(entry)"
                >
                  <ui-icon
                    name="expand"
                    [size]="16"
                    class="transition-transform motion-reduce:transition-none"
                    [class.rotate-180]="opened() === entry.position"
                  />
                </button>
              </div>
              @if (opened() === entry.position) {
                <div
                  [id]="'details-' + entry.position"
                  class="mt-3 flex flex-col gap-3 rounded-md bg-ground p-4 text-sm sm:ml-22"
                >
                  @let plain = statementsOf(entry);
                  @if (plain.length > 0) {
                    <ul class="flex list-disc flex-col gap-1 pl-5 wrap-anywhere">
                      @for (each of plain; track $index) {
                        <li>{{ each }}</li>
                      }
                    </ul>
                  } @else if (!bookkeeping(entry)) {
                    <!-- Which fields changed, not to what: their values are in the change log (ADR 0051). -->
                    @if (changedFields(entry); as fields) {
                      <p i18n>Changed: {{ fields }}</p>
                    }
                    @let changes = changesOf(entry);
                    @if (changes.length > 0) {
                      <table class="w-full text-left">
                        <caption class="sr-only" i18n>
                          What changed
                        </caption>
                        <thead>
                          <tr class="font-mono text-xs tracking-widest text-muted uppercase">
                            <th scope="col" class="pr-4 pb-2 font-normal" i18n>Field</th>
                            <th scope="col" class="pr-4 pb-2 font-normal" i18n>Before</th>
                            <th scope="col" class="pb-2 font-normal" i18n>After</th>
                          </tr>
                        </thead>
                        <tbody>
                          @for (change of changes; track change.field) {
                            <tr class="align-top">
                              <th scope="row" class="py-1 pr-4 font-semibold">
                                {{ change.field }}
                              </th>
                              <!-- Long addresses break anywhere, so the table never gets wider than the page. -->
                              <td class="py-1 pr-4 wrap-anywhere text-muted">
                                <ng-container
                                  *ngTemplateOutlet="value; context: { $implicit: change.before }"
                                />
                              </td>
                              <td class="py-1 font-bold wrap-anywhere">
                                <ng-container
                                  *ngTemplateOutlet="value; context: { $implicit: change.after }"
                                />
                              </td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    }
                  }
                  @if (aboutValues(entry)) {
                    <!-- The log proves the values by their hash; they are kept with the invoice and
                         go with its document (GDPR, ADR 0042). -->
                    <div
                      class="flex flex-col items-start gap-2 rounded-md border border-subtle bg-surface p-3 text-muted"
                    >
                      <p i18n>
                        <span class="font-bold text-ink"
                          >The values themselves are not in the audit log</span
                        >
                        but with the invoice (GDPR); the log proves them by a fingerprint.
                      </p>
                      @if (entry.about?.invoiceId) {
                        <button
                          uiButton="text"
                          size="small"
                          type="button"
                          aria-haspopup="dialog"
                          (click)="openInvoice(entry)"
                          i18n
                        >
                          See the values and their history at the invoice
                        </button>
                      }
                    </div>
                  } @else if (entry.about?.invoiceId) {
                    <button
                      uiButton="text"
                      size="small"
                      type="button"
                      class="self-start"
                      aria-haspopup="dialog"
                      (click)="openInvoice(entry)"
                      i18n
                    >
                      Open the invoice
                    </button>
                  }
                  <dl
                    class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-dashed border-line pt-3 font-mono text-xs text-muted"
                  >
                    <dt i18n>Entry</dt>
                    <dd class="text-ink" i18n>no. {{ entry.position }}</dd>
                    <dt i18n>Time</dt>
                    <dd class="text-ink">{{ entry.occurredAt | date: 'full' }}</dd>
                    <dt i18n>Checksum</dt>
                    <dd class="break-all text-ink">{{ entry.hash }}</dd>
                  </dl>
                  @if (bookkeeping(entry)) {
                    <details class="text-xs">
                      <summary class="cursor-pointer font-bold text-accent" i18n>
                        Show the stored data
                      </summary>
                      <pre
                        class="mt-2 overflow-x-auto font-mono whitespace-pre-wrap wrap-anywhere"
                        >{{ stored(entry) }}</pre>
                    </details>
                  }
                </div>
              }
            </li>
          </ng-template>
          <!-- A missing value is a dash to the eye; screen readers often skip a lone dash. -->
          <ng-template #value let-text>
            @if (text === null) {
              <span aria-hidden="true">—</span><span class="sr-only" i18n>none</span>
            } @else {
              {{ text }}
            }
          </ng-template>
          @if (next() !== null) {
            <div class="flex flex-col items-center gap-3 border-t border-subtle px-4 py-5 sm:px-8">
              @if (olderFailure(); as message) {
                <ui-alert class="self-stretch">{{ message }}</ui-alert>
              }
              <!-- Stays when loading fails, so focus stays on it to try again. -->
              <button
                uiButton="secondary"
                size="small"
                type="button"
                [attr.aria-disabled]="loadingOlder() || null"
                (click)="loadOlder()"
                i18n
              >
                Load older entries
              </button>
            </div>
          }
        } @else {
          <p class="p-8 text-muted" i18n>Loading entries…</p>
        }
      </section>
    }
  `,
})
export class AuditLog {
  protected readonly organizations = inject(Organizations);
  private readonly api = inject(AuditLogService);
  private readonly membersApi = inject(MembersService);
  private readonly locale = inject(LOCALE_ID);
  // The day of an entry in the same time zone as its time, which the date pipe shows.
  private readonly timezone = inject(DATE_PIPE_DEFAULT_OPTIONS, { optional: true })?.timezone;
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly dialog = inject(Dialog);

  /** The page asks nothing of those who may not read the log; the backend would refuse it anyway. */
  protected readonly allowed = computed(() => this.organizations.can('VIEW_AUDIT_LOG'));

  protected readonly areas = AREAS;
  protected readonly area = signal<Area | null>(null);
  protected readonly actor = signal<string | null>(null);
  protected readonly period = signal<Period>('last-30-days');
  protected readonly ANYONE = ANYONE;
  protected readonly personChoices = computed<Choice[]>(() => [
    { value: ANYONE, label: $localize`All people` },
    ...(this.people() ?? []).map((member) => ({ value: member.userId, label: this.name(member) })),
  ]);
  protected readonly periodChoices: Choice[] = [
    { value: 'last-30-days', label: $localize`Last 30 days` },
    { value: 'this-year', label: $localize`This year` },
    { value: 'all', label: $localize`Any time` },
  ];
  /**
   * The filters on, each a chip that takes it off. The last 30 days are the default, yet they hide
   * older entries: a chip as well.
   */
  protected readonly chips = computed(() => {
    const chips: { label: string; remove: () => void }[] = [];
    if (this.actor() !== null) {
      const person = this.personChoices().find((choice) => choice.value === this.actor());
      chips.push({ label: person?.label ?? '', remove: () => this.pickActor(ANYONE) });
    }
    if (this.period() !== 'all') {
      const period = this.periodChoices.find((choice) => choice.value === this.period());
      chips.push({ label: period?.label ?? '', remove: () => this.pickPeriod('all') });
    }
    return chips;
  });
  /** Anything narrows the log: an area or a filter. */
  protected readonly filtered = computed(() => this.area() !== null || this.chips().length > 0);
  // Fixed when the period is chosen, so that later pages and midnight do not move it.
  private since = periodStart('last-30-days', new Date())?.toISOString();

  private readonly entries = signal<AuditLogEntry[] | null>(null);
  protected readonly next = signal<number | null>(null);
  protected readonly loading = signal(false);
  protected readonly loadingOlder = signal(false);
  protected readonly failed = signal(false);
  protected readonly failureMessage = signal('');
  protected readonly olderFailure = signal<string | null>(null);
  protected readonly listStatus = signal('');
  /** The entry whose details are shown, one at a time. */
  protected readonly opened = signal<number | null>(null);
  /** The current members, to filter by; former and deleted ones are not offered. */
  protected readonly people = signal<Member[] | null>(null);

  protected readonly check = signal<AuditLogCheck | null>(null);
  protected readonly checkFailure = signal<string | null>(null);
  protected readonly checking = signal(false);
  protected readonly exporting = signal(false);
  protected readonly exportFailure = signal<string | null>(null);

  /** Days in the user's time zone, newest first, as the entries arrive. */
  protected readonly days = computed<Day[] | null>(() => {
    const entries = this.entries();
    if (!entries) {
      return null;
    }
    const days: { label: string; entries: AuditLogEntry[] }[] = [];
    for (const entry of entries) {
      const label = formatDate(entry.occurredAt, 'fullDate', this.locale, this.timezone);
      const last = days.at(-1);
      if (last?.label === label) {
        last.entries.push(entry);
      } else {
        days.push({ label, entries: [entry] });
      }
    }
    return days.map((day) => ({
      label: day.label,
      count:
        day.entries.length === 1
          ? $localize`· 1 entry`
          : $localize`· ${day.entries.length}:count: entries`,
      lines: lines(day.entries),
    }));
  });

  protected readonly checkState = computed(() => {
    if (this.checkFailure()) {
      return 'failed';
    }
    const check = this.check();
    if (!check) {
      return 'unchecked';
    }
    if (check.firstBroken != null) {
      return 'broken';
    }
    return check.checkedUpTo == null ? 'empty' : 'consistent';
  });

  protected readonly checkClasses = computed(() => {
    switch (this.checkState()) {
      case 'consistent':
        return 'border-success-line bg-success-surface text-success-ink';
      case 'broken':
      case 'failed':
        return 'border-danger-line bg-danger-surface text-danger-ink';
      default:
        return 'border-line bg-ground';
    }
  });

  // Counts the filters chosen: an answer for an earlier one is not shown under a later one.
  private version = 0;
  private window: ReturnType<typeof openInvoiceWindow> | null = null;

  protected readonly name = displayName;
  protected readonly focusOutline = FOCUS_OUTLINE_INSET;

  constructor() {
    // The window lives outside the page: when the session ends or the organization changes, it goes
    // with the page, so no invoice of the one before stays on screen.
    this.destroyRef.onDestroy(() => this.window?.close());
    if (this.allowed()) {
      void this.reload();
      void this.loadPeople();
    }
  }

  protected areaLabel(area: Area): string {
    switch (area) {
      case 'document':
        return $localize`:audit log area:Documents`;
      case 'invoice':
        return $localize`:audit log area:Invoices`;
      case 'chart':
        return $localize`:audit log area:Chart of accounts`;
      case 'settings':
        return $localize`:audit log area:Settings`;
      case 'members':
        return $localize`:audit log area:Members`;
    }
  }

  /** The areas an export was filtered by, by the tabs that show them; others by their name. */
  private areaName(areas: string): string {
    const named = areas.split(',').map((area) => {
      const tab = AREAS.find((each) => AREA_PREFIXES[each].split(',').includes(area));
      return tab ? this.areaLabel(tab) : area;
    });
    return [...new Set(named)].join(', ');
  }

  protected pickArea(area: Area | null): void {
    this.area.set(area);
    void this.reload();
  }

  protected pickActor(actor: string): void {
    this.actor.set(actor === ANYONE ? null : actor);
    void this.reload();
  }

  protected pickPeriod(period: Period): void {
    this.period.set(period);
    this.since = periodStart(period, new Date())?.toISOString();
    void this.reload();
  }

  /** The whole log; the button goes with the empty list, so focus moves to the list. */
  protected resetFilters(): void {
    this.area.set(null);
    this.actor.set(null);
    this.pickPeriod('all');
    this.focus('entries');
  }

  /** Whether the entry names an account that still exists. */
  protected hasAccount(entry: AuditLogEntry): boolean {
    return Boolean(entry.actor && !entry.actor.deleted);
  }

  protected readonly bySystem = bySystem;
  protected readonly weighty = weighty;
  protected readonly aboutValues = aboutValues;
  protected readonly bundleSteps = bundleSteps;
  /** The bundles shown entry by entry. */
  protected readonly unfolded = signal(new Set<string>());

  protected actorName(entry: AuditLogEntry): string {
    if (bySystem(entry)) {
      return 'rechnum';
    }
    if (!entry.actor) {
      // Nobody signed in, such as an invitee declining through the link sent to their address.
      return String(entry.oldValue?.['email'] ?? $localize`Someone without an account`);
    }
    return entry.actor.deleted ? $localize`A deleted account` : this.personName(entry.actor);
  }

  protected letters(entry: AuditLogEntry): string {
    return entry.actor && !entry.actor.deleted && entry.actor.email
      ? avatarLetters({ ...entry.actor, email: entry.actor.email })
      : '?';
  }

  /**
   * Who acted in what role, then the entry's number, which the check and an audit name entries by:
   * the role the actor had when it happened, not today's.
   */
  protected meta(entry: AuditLogEntry): string {
    const number = unbroken($localize`no. ${entry.position}:position:`);
    if (bySystem(entry)) {
      return `${$localize`:done by rechnum itself:automatically`} · ${number}`;
    }
    if (!entry.actor) {
      return `${$localize`invited person, without an account`} · ${number}`;
    }
    return entry.actorRole
      ? `${roleLabel(entry.actorRole as Member.RoleEnum)} · ${number}`
      : number;
  }

  protected uploads(line: Line & { kind: 'bundle' }): number {
    return line.entries.filter((entry) => entry.action === 'document.uploaded').length;
  }

  /** The role of who uploaded them, and the numbers of the entries the line holds. */
  protected bundleMeta(line: Line & { kind: 'bundle' }): string {
    const numbers = line.entries.map((entry) => entry.position);
    const range = unbroken(
      $localize`no. ${Math.min(...numbers)}:first:–${Math.max(...numbers)}:last:`,
    );
    return line.upload.actorRole
      ? `${roleLabel(line.upload.actorRole as Member.RoleEnum)} · ${range}`
      : range;
  }

  protected unfold(key: string): void {
    const unfolded = new Set(this.unfolded());
    if (!unfolded.delete(key)) {
      unfolded.add(key);
    }
    this.unfolded.set(unfolded);
  }

  /** What happened, after the actor's name, with what it is about. */
  protected sentence(entry: AuditLogEntry): Sentence {
    return (
      bookkeepingSentence(entry, this.locale) ?? {
        before: this.otherSentence(entry),
        subject: null,
        after: '',
      }
    );
  }

  /** About documents and invoices: worded in plain statements, with the stored data on request. */
  protected bookkeeping(entry: AuditLogEntry): boolean {
    return entry.action.startsWith('document.') || entry.action.startsWith('invoice.');
  }

  protected statementsOf(entry: AuditLogEntry): string[] {
    return statements(entry, this.locale);
  }

  /** As the entry stored it, for support and auditors; the log is what it proves. */
  protected stored(entry: AuditLogEntry): string {
    return JSON.stringify(
      { before: entry.oldValue ?? null, after: entry.newValue ?? null },
      null,
      2,
    );
  }

  /** The invoice the entry is about, in its window over the log. */
  protected openInvoice(entry: AuditLogEntry): void {
    const { about } = entry;
    if (!about?.invoiceId || !about.documentId) {
      return;
    }
    const window = (this.window = openInvoiceWindow(this.dialog, {
      id: about.invoiceId,
      documentId: about.documentId,
      number: about.number ?? null,
      sender: about.sender ?? null,
    }));
    window.closed.subscribe(() => {
      if (this.window === window) {
        this.window = null;
      }
    });
  }

  /** What happened in the organization's own areas; for an action this client does not know, its name. */
  private otherSentence(entry: AuditLogEntry): string {
    const subject = entry.subject ? this.subjectName(entry.subject) : '';
    const email = String(entry.newValue?.['email'] ?? entry.oldValue?.['email'] ?? '');
    switch (entry.action) {
      case 'member.joined':
        return $localize`joined through an invitation.`;
      case 'member.left':
        return $localize`left the organization.`;
      case 'member.removed':
        return $localize`removed ${subject}:member:.`;
      case 'member.role_changed':
        return $localize`changed the role of ${subject}:member: from ${this.role(entry.oldValue)}:before: to ${this.role(entry.newValue)}:after:.`;
      case 'invitation.created':
        return $localize`invited ${email}:email:.`;
      case 'invitation.renewed':
        return $localize`renewed the invitation for ${email}:email:.`;
      case 'invitation.resent':
        return $localize`sent the invitation to ${email}:email: again.`;
      case 'invitation.revoked':
        return $localize`withdrew the invitation for ${email}:email:.`;
      case 'invitation.declined':
        return $localize`declined the invitation.`;
      case 'organization.created':
        // Named as it is now: the entry holds its id only (#521).
        return $localize`created ${this.organizations.current()?.name ?? ''}:organization:.`;
      case 'audit_log.exported':
        return $localize`exported the audit log.`;
      case 'analysis.thresholds_changed':
        return $localize`changed the thresholds of the analysis.`;
      case 'organization.tax_ids_changed':
        return $localize`changed the tax ids.`;
      case 'organization.chart_changed':
        return $localize`chose the chart of accounts.`;
      case 'chart.copy_added':
        return $localize`copied a chart of accounts.`;
      case 'chart.copy_renamed':
        return $localize`renamed a copy of a chart of accounts.`;
      case 'chart.copy_deleted':
        return $localize`deleted a copy of a chart of accounts.`;
      case 'chart.account_changed':
        return $localize`changed an account of a copy of a chart of accounts.`;
      case 'chart.account_added':
        return $localize`added an account to a copy of a chart of accounts.`;
      case 'chart.account_unused':
        return $localize`marked an account of a copy as used or not.`;
      case 'chart.account_reset':
        return $localize`set an account of a copy back to the standard.`;
      case 'chart.account_removed':
        return $localize`removed an account from a copy of a chart of accounts.`;
      case 'organization.lines_of_business_changed':
        return $localize`changed the lines of business.`;
      // Which site and what it said are in the change log, not here (ADR 0051).
      case 'organization.site_added':
        return $localize`added a site.`;
      case 'organization.site_changed':
        return $localize`changed a site.`;
      case 'organization.site_removed':
        return $localize`removed a site.`;
      case 'organization.head_office_changed':
        return $localize`changed the head office.`;
      default:
        return entry.action;
    }
  }

  protected toggle(entry: AuditLogEntry): void {
    this.opened.update((opened) => (opened === entry.position ? null : entry.position));
  }

  /** Starts with the visible label, so voice control finds the button by what it shows. */
  protected detailsLabel(entry: AuditLogEntry): string {
    return $localize`Details of entry no. ${entry.position}:position:`;
  }

  /** The fields an entry names as changed, as the page labels them; none for other entries. */
  protected changedFields(entry: AuditLogEntry): string | null {
    const fields = entry.newValue?.['fields'];
    return Array.isArray(fields)
      ? fields.map((field) => this.fieldLabel(String(field))).join(', ')
      : null;
  }

  /** Each value the entry recorded, before and after. */
  protected changesOf(entry: AuditLogEntry): Change[] {
    const before = entry.oldValue ?? {};
    const after = entry.newValue ?? {};
    const rank = (field: string) => {
      const known = FIELD_ORDER.indexOf(field);
      return known === -1 ? FIELD_ORDER.length : known;
    };
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((field) => !HIDDEN_FIELDS.has(field))
      .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    return fields.map((field) => ({
      field: this.fieldLabel(field),
      before: this.valueText(field, before[field]),
      after: this.valueText(field, after[field]),
    }));
  }

  private fieldLabel(field: string): string {
    switch (field) {
      case 'role':
        return $localize`Role`;
      case 'email':
        return $localize`Email`;
      case 'name':
        return $localize`Name`;
      case 'expiresAt':
        return $localize`Valid until`;
      case 'average':
        return $localize`Average of an invoice`;
      case 'minimum':
        return $localize`At least for each value`;
      case 'vatId':
        return $localize`VAT id`;
      case 'taxNumber':
        return $localize`Tax number`;
      case 'smallBusiness':
        return $localize`Small business (§ 19 UStG)`;
      case 'chart':
        return $localize`Chart of accounts`;
      case 'standard':
        return $localize`Standard`;
      case 'linesOfBusiness':
        return $localize`Lines of business`;
      case 'main':
        return $localize`Main line of business`;
      case 'street':
        return $localize`Street and number`;
      case 'postcode':
        return $localize`Postcode`;
      case 'city':
        return $localize`City`;
      case 'headOffice':
        return $localize`Head office`;
      case 'invitedBy':
        return $localize`Invited by`;
      case 'area':
        return $localize`Area`;
      case 'actor':
        return $localize`Person`;
      case 'from':
        return $localize`From`;
      case 'until':
        return $localize`Until`;
      case 'entries':
        return $localize`Entries`;
      case 'head':
        return $localize`Newest entry then`;
      default:
        return field;
    }
  }

  private valueText(field: string, value: unknown): string | null {
    if (value === undefined || value === null) {
      return null;
    }
    switch (field) {
      case 'role':
        return roleLabel(String(value) as Member.RoleEnum);
      case 'average':
      case 'minimum':
        return `${String(value)} %`;
      case 'expiresAt':
      case 'from':
      case 'until':
        return this.date(value);
      case 'area':
        return this.areaName(String(value));
      case 'actor':
      case 'invitedBy':
        return this.memberName(String(value));
      case 'head': {
        // The state of the log the export was read at (ADR 0028): its newest entry and checksum.
        const head = value as { position?: unknown; hash?: unknown };
        return typeof head === 'object' && head.position !== undefined
          ? $localize`no. ${String(head.position)}:position:, checksum ${String(head.hash)}:hash:`
          : JSON.stringify(value);
      }
      default:
        return typeof value === 'object' ? JSON.stringify(value) : String(value);
    }
  }

  /** A recorded time; a value that is none is shown as it was recorded rather than breaking the page. */
  private date(value: unknown): string {
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
      return String(value);
    }
    return formatDate(value, 'medium', this.locale, this.timezone);
  }

  /**
   * A member by name. Not found among the current members, they have left; with the members not
   * loaded, the page cannot tell and says so rather than guess.
   */
  private memberName(userId: string): string {
    const people = this.people();
    if (!people) {
      return $localize`a person whose name could not be loaded`;
    }
    const member = people.find((person) => person.userId === userId);
    return member ? displayName(member) : $localize`a former member`;
  }

  /**
   * Adds the next page below the shown ones. Should it fail, the list stays and so does the button,
   * with focus on it to try again.
   */
  protected async loadOlder(): Promise<void> {
    const before = this.next();
    const shown = this.entries()?.length ?? 0;
    if (this.loadingOlder() || before === null) {
      return;
    }
    const version = this.version;
    this.loadingOlder.set(true);
    this.olderFailure.set(null);
    try {
      const page = await firstValueFrom(this.list(before));
      if (this.outdated(version)) {
        return;
      }
      this.entries.set([...(this.entries() ?? []), ...page.entries]);
      this.next.set(page.next ?? null);
      this.listStatus.set($localize`Older entries loaded: ${page.entries.length}:count:.`);
      // The button goes with the last page: focus moves on to the first entry it brought, or to the
      // last one shown when it brought none.
      if (this.next() === null) {
        const entries = this.entries() ?? [];
        const target = entries[shown] ?? entries.at(-1);
        this.focus(target ? this.lineId(target) : 'entries-empty');
      }
    } catch (error) {
      if (!this.outdated(version)) {
        this.olderFailure.set(apiFailureMessage(apiFailure(error)));
      }
    } finally {
      if (!this.outdated(version)) {
        this.loadingOlder.set(false);
      }
    }
  }

  protected async retry(): Promise<void> {
    if (this.loading()) {
      return;
    }
    await this.reload();
    if (!this.failed() && !this.destroyRef.destroyed) {
      const first = this.entries()?.[0];
      this.focus(first ? this.lineId(first) : 'entries-empty');
    }
  }

  /** The line that shows an entry: its own, or the bundle's, which holds it folded away. */
  private lineId(entry: AuditLogEntry): string {
    for (const line of this.days()?.flatMap((day) => day.lines) ?? []) {
      if (line.kind === 'entry' && line.entry === entry) {
        return `entry-${entry.position}`;
      }
      if (line.kind === 'bundle' && line.entries.includes(entry)) {
        return line.key;
      }
    }
    return 'entries';
  }

  /** Recomputes the chain on request: each check counts towards an hourly limit (ADR 0027). */
  protected async runCheck(): Promise<void> {
    if (this.checking()) {
      return;
    }
    this.checking.set(true);
    this.checkFailure.set(null);
    try {
      const result = await firstValueFrom(this.api.checkAuditLog());
      if (!this.destroyRef.destroyed) {
        this.check.set(result);
      }
    } catch (error) {
      if (!this.destroyRef.destroyed) {
        this.check.set(null);
        this.checkFailure.set(apiFailureMessage(apiFailure(error)));
      }
    } finally {
      if (!this.destroyRef.destroyed) {
        this.checking.set(false);
      }
    }
  }

  /** Downloads the entries the filters show; the export is recorded in the log (ADR 0028). */
  protected async export(): Promise<void> {
    if (this.exporting()) {
      return;
    }
    this.exporting.set(true);
    this.exportFailure.set(null);
    try {
      const response: HttpResponse<Blob> = await firstValueFrom(
        this.api.exportAuditLog(
          this.areaPrefixes(),
          this.actor() ?? undefined,
          this.since,
          undefined,
          'response',
        ),
      );
      if (this.destroyRef.destroyed) {
        return;
      }
      saveDownload(this.document, response, 'audit-log.csv');
      // The export's own entry is the newest now; the pages loaded below stay.
      void this.addNewest();
    } catch (error) {
      if (!this.destroyRef.destroyed) {
        this.exportFailure.set(exportFailureMessage(error));
      }
    } finally {
      if (!this.destroyRef.destroyed) {
        this.exporting.set(false);
      }
    }
  }

  /** The newest page for the filters chosen, from the start. */
  private async reload(): Promise<void> {
    const version = ++this.version;
    this.loading.set(true);
    this.entries.set(null);
    this.next.set(null);
    this.olderFailure.set(null);
    this.loadingOlder.set(false);
    // A panel opened under another filter does not open again by itself.
    this.opened.set(null);
    try {
      const page = await firstValueFrom(this.list());
      if (this.outdated(version)) {
        return;
      }
      this.entries.set(page.entries);
      this.next.set(page.next ?? null);
      this.failed.set(false);
      this.listStatus.set(
        page.entries.length === 0
          ? $localize`No entries for this selection.`
          : $localize`Entries shown: ${page.entries.length}:count:.`,
      );
    } catch (error) {
      if (this.outdated(version)) {
        return;
      }
      const failure = apiFailure(error);
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden) {
        // No longer allowed, e.g. after a change of role: the permissions reloaded, the page says so
        // and the navigation leaves the page out.
        await this.organizations.selectAny().catch(() => undefined);
        if (this.outdated(version)) {
          return;
        }
      }
      this.failureMessage.set(apiFailureMessage(failure));
      this.failed.set(true);
    } finally {
      if (!this.outdated(version)) {
        this.loading.set(false);
      }
    }
  }

  /** Puts entries written since the first page above the shown ones. */
  private async addNewest(): Promise<void> {
    const version = this.version;
    try {
      const page = await firstValueFrom(this.list());
      const shown = this.entries();
      if (this.outdated(version) || !shown) {
        return;
      }
      const newest = shown[0]?.position ?? 0;
      this.entries.set([...page.entries.filter((entry) => entry.position > newest), ...shown]);
    } catch {
      // The export itself worked; its entry appears with the next load of the list.
    }
  }

  private list(before?: number) {
    return this.api.listAuditLog(
      this.areaPrefixes(),
      this.actor() ?? undefined,
      this.since,
      undefined,
      before,
      PAGE_SIZE,
    );
  }

  private areaPrefixes(): string | undefined {
    const area = this.area();
    return area ? AREA_PREFIXES[area] : undefined;
  }

  private async loadPeople(): Promise<void> {
    try {
      const members = await firstValueFrom(this.membersApi.listMembers());
      if (!this.destroyRef.destroyed) {
        this.people.set(members);
      }
    } catch {
      // The filter then offers all people only, and the details say a name could not be loaded; the
      // list shows its own failure if the API is down.
    }
  }

  private personName(person: Person): string {
    return person.email ? displayName({ ...person, email: person.email }) : '';
  }

  private subjectName(subject: Person): string {
    if (subject.deleted) {
      return $localize`a deleted account`;
    }
    // Entries from before the member's copy was kept have neither name nor address.
    return this.personName(subject) || $localize`a member`;
  }

  private role(values: AuditLogEntry['oldValue']): string {
    const role = values?.['role'];
    return typeof role === 'string' ? roleLabel(role as Member.RoleEnum) : '';
  }

  private focus(id: string): void {
    afterNextRender(() => this.document.getElementById(id)?.focus(), { injector: this.injector });
  }

  private outdated(version: number): boolean {
    return this.destroyRef.destroyed || version !== this.version;
  }
}

/**
 * An entry's number kept on one line: the meta around it wraps on a narrow screen (WCAG 1.4.10),
 * "no." and its number stay together.
 */
function unbroken(text: string): string {
  return text.replaceAll(' ', '\u00A0');
}

/** The start of the period in the user's time zone, or none for all entries. */
export function periodStart(period: Period, now: Date): Date | undefined {
  switch (period) {
    case 'last-30-days':
      // Today and the 29 days before it.
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
    case 'this-year':
      return new Date(now.getFullYear(), 0, 1);
    case 'all':
      return undefined;
  }
}

function exportFailureMessage(error: unknown): string {
  const failure = apiFailure(error);
  if (failure.kind === 'rejected' && failure.status === HttpStatusCode.UnprocessableEntity) {
    return $localize`These are more entries than one export holds. Choose a shorter period and export period by period.`;
  }
  if (failure.kind === 'rate-limited') {
    return failure.retryAfterMinutes === 1
      ? $localize`You have exported often in the last hour. Please try again in a minute.`
      : $localize`You have exported often in the last hour. Please try again in ${failure.retryAfterMinutes}:minutes: minutes.`;
  }
  return apiFailureMessage(failure);
}
