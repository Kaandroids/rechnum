import { DATE_PIPE_DEFAULT_OPTIONS, DatePipe, DOCUMENT, formatDate } from '@angular/common';
import { HttpResponse, HttpStatusCode } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  LOCALE_ID,
  signal,
  viewChild,
} from '@angular/core';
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
import { avatarLetters, displayName } from '../auth/person';
import { Session } from '../auth/session';
import { UiAlert, UiButton, UiHeading, UiSelect } from '../ui';
import { Organizations } from './organizations';
import { roleLabel } from './roles';

type Area = 'member' | 'invitation' | 'organization' | 'audit_log';
type Period = 'last-30-days' | 'this-year' | 'all';

const AREAS: readonly Area[] = ['member', 'invitation', 'organization', 'audit_log'];
const PAGE_SIZE = 50;

/** A day of entries, as the list shows them. */
interface Day {
  label: string;
  entries: AuditLogEntry[];
}

/**
 * Every change to the organization, who made it and when (#191). Entries cannot be changed or
 * deleted (GoBD, ADR 0016); owners and admins read them (ADR 0024), check their chain (ADR 0027)
 * and export them for an audit (ADR 0028).
 */
@Component({
  selector: 'app-audit-log',
  imports: [DatePipe, UiAlert, UiButton, UiHeading, UiSelect],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-7' },
  template: `
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div class="flex max-w-2xl min-w-0 flex-1 basis-80 flex-col gap-2">
        <h1 uiHeading i18n>Audit log</h1>
        <p class="text-muted" i18n>
          Every change to {{ organizations.current()?.name }}, who made it and when. Entries cannot
          be changed or deleted.
        </p>
      </div>
      <div class="flex w-56 shrink-0 flex-col items-start gap-1 sm:items-end">
        <button
          uiButton="secondary"
          type="button"
          [attr.aria-disabled]="exporting() || null"
          aria-describedby="export-hint"
          (click)="export()"
          i18n
        >
          Export
        </button>
        <!-- Values are written as they are, so that their checksums still match (ADR 0028). -->
        <p id="export-hint" class="text-xs text-muted sm:text-right" i18n>
          The entries shown, as a CSV file for audit tools. Import it rather than opening it by
          double-click.
        </p>
      </div>
    </div>
    <!-- There from the start, so what appears in it is read out. -->
    <div aria-live="polite">
      @if (exportFailure(); as message) {
        <ui-alert>{{ message }}</ui-alert>
      }
    </div>

    <div aria-live="polite">
      <div
        class="flex flex-wrap items-center gap-3 rounded-lg border p-4 text-sm"
        [class]="checkClasses()"
      >
        <p class="min-w-60 flex-1">
          @switch (checkState()) {
            @case ('consistent') {
              <ng-container i18n
                >Consistent: every entry up to no. {{ check()?.checkedUpTo }} matches its checksum
                and the entry before it. Checked on
                {{ check()?.checkedAt | date: 'medium' }}.</ng-container
              >
            }
            @case ('empty') {
              <ng-container i18n>No entries to check yet.</ng-container>
            }
            @case ('broken') {
              <span class="font-extrabold" i18n
                >Entry no. {{ check()?.firstBroken }} does not match its checksum or the entry
                before it.</span
              >
              <ng-container i18n>
                An entry was changed or removed outside rechnum. Checked on
                {{ check()?.checkedAt | date: 'medium' }}.</ng-container
              >
            }
            @case ('failed') {
              {{ checkFailure() }}
            }
            @default {
              <ng-container i18n
                >Check whether every entry still matches its checksum and the entry before
                it.</ng-container
              >
            }
          }
        </p>
        <button
          uiButton="secondary"
          size="small"
          type="button"
          [attr.aria-disabled]="checking() || null"
          (click)="runCheck()"
          i18n
        >
          Check now
        </button>
      </div>
    </div>

    <div class="flex flex-wrap items-end gap-4">
      <div
        role="group"
        aria-label="Area"
        i18n-aria-label
        class="flex flex-wrap gap-1 rounded-md bg-subtle p-1"
      >
        <button
          type="button"
          [class]="areaClasses(null)"
          [attr.aria-pressed]="area() === null"
          (click)="pickArea(null)"
          i18n
        >
          All
        </button>
        @for (each of areas; track each) {
          <button
            type="button"
            [class]="areaClasses(each)"
            [attr.aria-pressed]="area() === each"
            (click)="pickArea(each)"
          >
            {{ areaLabel(each) }}
          </button>
        }
      </div>
      <div class="flex flex-col gap-1.5">
        <label for="log-person" class="text-sm font-semibold" i18n>Person</label>
        <select
          id="log-person"
          uiSelect
          [value]="actor() ?? ''"
          (change)="pickActor($any($event.target).value)"
        >
          <option value="" i18n>All people</option>
          @for (member of people(); track member.userId) {
            <option [value]="member.userId">{{ name(member) }}</option>
          }
        </select>
      </div>
      <div class="flex flex-col gap-1.5">
        <label for="log-period" class="text-sm font-semibold" i18n>Period</label>
        <select
          id="log-period"
          uiSelect
          [value]="period()"
          (change)="pickPeriod($any($event.target).value)"
        >
          <option value="last-30-days" i18n>Last 30 days</option>
          <option value="this-year" i18n>This year</option>
          <option value="all" i18n>All</option>
        </select>
      </div>
    </div>

    <section
      aria-labelledby="entries-heading"
      class="overflow-hidden rounded-lg border border-subtle bg-surface"
    >
      <h2 #heading id="entries-heading" tabindex="-1" class="sr-only" i18n>Entries</h2>
      @if (failed()) {
        <div class="flex flex-col items-start gap-3 p-8">
          <ui-alert class="self-stretch">{{ failureMessage() }}</ui-alert>
          <button
            #retryButton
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
          <p class="p-8 text-muted" i18n>No entries for this selection.</p>
        }
        @for (day of days; track day.label) {
          <div>
            <h3
              class="border-t border-subtle bg-ground px-4 py-3.5 sm:px-8 font-mono text-xs tracking-widest text-muted uppercase first:border-t-0"
            >
              {{ day.label }}
            </h3>
            <ol>
              @for (entry of day.entries; track entry.position) {
                <li
                  [id]="'entry-' + entry.position"
                  tabindex="-1"
                  class="flex flex-wrap items-start gap-4 border-t border-subtle px-4 py-4 outline-none sm:px-8"
                >
                  <span class="w-13 shrink-0 pt-2 font-mono text-sm text-muted">{{
                    entry.occurredAt | date: 'shortTime'
                  }}</span>
                  <span
                    aria-hidden="true"
                    class="flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-extrabold"
                    [class]="
                      hasAccount(entry)
                        ? 'bg-subtle'
                        : 'border border-dashed border-line-strong bg-surface text-muted'
                    "
                    >{{ letters(entry) }}</span
                  >
                  <div class="flex min-w-64 flex-1 flex-col gap-1">
                    <span class="leading-snug"
                      ><span class="font-extrabold">{{ actorName(entry) }}</span>
                      {{ sentence(entry) }}</span
                    >
                    <span class="text-sm text-muted">{{ actorNote(entry) }}</span>
                  </div>
                  <span
                    class="mt-1 inline-flex h-7 items-center rounded-full border border-line bg-ground px-3 text-sm font-bold"
                    >{{ areaOf(entry) }}</span
                  >
                </li>
              }
            </ol>
          </div>
        }
        @if (next() !== null) {
          <div class="flex justify-center border-t border-subtle px-8 py-5">
            <button
              uiButton="secondary"
              size="small"
              type="button"
              [attr.aria-disabled]="loading() || null"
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
  `,
})
export class AuditLog {
  protected readonly organizations = inject(Organizations);
  private readonly api = inject(AuditLogService);
  private readonly membersApi = inject(MembersService);
  private readonly session = inject(Session);
  private readonly locale = inject(LOCALE_ID);
  // The day of an entry in the same time zone as its time, which the date pipe shows.
  private readonly timezone = inject(DATE_PIPE_DEFAULT_OPTIONS, { optional: true })?.timezone;
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly retryButton = viewChild<ElementRef<HTMLElement>>('retryButton');

  protected readonly areas = AREAS;
  protected readonly area = signal<Area | null>(null);
  protected readonly actor = signal<string | null>(null);
  protected readonly period = signal<Period>('last-30-days');

  private readonly entries = signal<AuditLogEntry[] | null>(null);
  protected readonly next = signal<number | null>(null);
  protected readonly loading = signal(false);
  protected readonly failed = signal(false);
  protected readonly failureMessage = signal('');
  /** The current members, to filter by; former and deleted ones are not offered. */
  protected readonly people = signal<Member[]>([]);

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
    const days: Day[] = [];
    for (const entry of entries) {
      const label = formatDate(entry.occurredAt, 'fullDate', this.locale, this.timezone);
      const last = days.at(-1);
      if (last?.label === label) {
        last.entries.push(entry);
      } else {
        days.push({ label, entries: [entry] });
      }
    }
    return days;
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

  // Counts loads, so an older answer that arrives late does not replace the list of a newer filter.
  private loads = 0;
  private checks = 0;

  protected readonly name = displayName;

  constructor() {
    void this.load();
    void this.loadPeople();
  }

  protected areaLabel(area: Area): string {
    switch (area) {
      case 'member':
        return $localize`Members`;
      case 'invitation':
        return $localize`Invitations`;
      case 'organization':
        return $localize`Organization`;
      case 'audit_log':
        return $localize`Audit log`;
    }
  }

  protected areaOf(entry: AuditLogEntry): string {
    const area = entry.action.split('.')[0];
    return (AREAS as readonly string[]).includes(area) ? this.areaLabel(area as Area) : area;
  }

  protected areaClasses(area: Area | null): string {
    const base = 'h-9 rounded-sm px-3.5 text-sm font-bold';
    return this.area() === area
      ? `${base} bg-surface text-ink`
      : `${base} text-muted hover:text-ink`;
  }

  protected pickArea(area: Area | null): void {
    this.area.set(area);
    void this.load();
  }

  protected pickActor(actor: string): void {
    this.actor.set(actor || null);
    void this.load();
  }

  protected pickPeriod(period: Period): void {
    this.period.set(period);
    void this.load();
  }

  /** Whether the entry names an account that still exists. */
  protected hasAccount(entry: AuditLogEntry): boolean {
    return Boolean(entry.actor && !entry.actor.deleted);
  }

  protected actorName(entry: AuditLogEntry): string {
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

  /** The role the actor had when it happened, not today's. */
  protected actorNote(entry: AuditLogEntry): string {
    if (!entry.actor) {
      return $localize`invited person, without an account`;
    }
    return entry.actorRole
      ? $localize`as ${roleLabel(entry.actorRole as Member.RoleEnum)}:role:`
      : '';
  }

  /** What happened, after the actor's name; for an action this client does not know, its name. */
  protected sentence(entry: AuditLogEntry): string {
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
        return $localize`created ${String(entry.newValue?.['name'] ?? '')}:organization:.`;
      case 'audit_log.exported':
        return $localize`exported the audit log.`;
      default:
        return entry.action;
    }
  }

  protected async loadOlder(): Promise<void> {
    const before = this.next();
    if (this.loading() || before === null) {
      return;
    }
    const shown = this.entries()?.length ?? 0;
    await this.load(before);
    // The button goes once the last page is shown: focus moves on to the first entry it brought.
    const first = this.entries()?.[shown];
    if (first && this.next() === null) {
      this.focus(`entry-${first.position}`);
    }
  }

  protected async retry(): Promise<void> {
    if (this.loading()) {
      return;
    }
    await this.load();
    if (!this.failed()) {
      afterNextRender(() => this.heading()?.nativeElement.focus(), { injector: this.injector });
    }
  }

  /** Recomputes the chain on request: each check counts towards an hourly limit (ADR 0027). */
  protected async runCheck(): Promise<void> {
    if (this.checking()) {
      return;
    }
    const check = ++this.checks;
    this.checking.set(true);
    this.checkFailure.set(null);
    try {
      const result = await firstValueFrom(this.api.checkAuditLog());
      if (!this.destroyRef.destroyed && check === this.checks) {
        this.check.set(result);
      }
    } catch (error) {
      if (!this.destroyRef.destroyed && check === this.checks) {
        this.check.set(null);
        this.checkFailure.set(apiFailureMessage(apiFailure(error)));
      }
    } finally {
      if (!this.destroyRef.destroyed && check === this.checks) {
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
    const { area, actor, from } = this.filter();
    try {
      const response: HttpResponse<Blob> = await firstValueFrom(
        this.api.exportAuditLog(area, actor, from, undefined, 'response'),
      );
      if (this.destroyRef.destroyed) {
        return;
      }
      this.download(response);
      // The export's own entry is the newest now.
      void this.load();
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

  private download(response: HttpResponse<Blob>): void {
    const name =
      /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ??
      'audit-log.csv';
    const url = URL.createObjectURL(response.body ?? new Blob());
    const link = this.document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  }

  private async load(before?: number): Promise<void> {
    const load = ++this.loads;
    this.loading.set(true);
    if (before === undefined) {
      // A new filter starts from the newest entry.
      this.entries.set(null);
      this.next.set(null);
    }
    const { area, actor, from } = this.filter();
    try {
      const page = await firstValueFrom(
        this.api.listAuditLog(area, actor, from, undefined, before, PAGE_SIZE),
      );
      if (this.outdated(load)) {
        return;
      }
      this.entries.set(
        before === undefined ? page.entries : [...(this.entries() ?? []), ...page.entries],
      );
      this.next.set(page.next ?? null);
      this.failed.set(false);
    } catch (error) {
      if (this.outdated(load)) {
        return;
      }
      const failure = apiFailure(error);
      if (failure.kind === 'rejected' && failure.status === HttpStatusCode.Forbidden) {
        // No longer allowed to read the log, e.g. after a change of role: a fresh token tells the
        // shell, which hides the page from the navigation.
        await this.session.refresh();
        this.failureMessage.set($localize`Only owners and administrators read the audit log.`);
      } else {
        this.failureMessage.set(apiFailureMessage(failure));
      }
      this.failed.set(true);
    } finally {
      if (!this.outdated(load)) {
        this.loading.set(false);
      }
    }
  }

  private async loadPeople(): Promise<void> {
    try {
      const members = await firstValueFrom(this.membersApi.listMembers());
      if (!this.destroyRef.destroyed) {
        this.people.set(members);
      }
    } catch {
      // The filter then offers all people only; the list shows its own failure if the API is down.
    }
  }

  private filter(): { area?: string; actor?: string; from?: string } {
    return {
      area: this.area() ?? undefined,
      actor: this.actor() ?? undefined,
      from: periodStart(this.period(), new Date())?.toISOString(),
    };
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

  private outdated(load: number): boolean {
    return this.destroyRef.destroyed || load !== this.loads;
  }
}

/** The start of the period in the user's time zone, or none for all entries. */
export function periodStart(period: Period, now: Date): Date | undefined {
  switch (period) {
    case 'last-30-days':
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30);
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
