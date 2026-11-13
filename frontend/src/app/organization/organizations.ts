import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { OrganizationsService, UserOrganization } from '../api';
import { Session } from '../auth/session';

const RECENT_KEY = 'rechnum.recent-organizations';
const RECENT_KEPT = 5;

/** The user's organizations and the one this tab works in. */
@Injectable({ providedIn: 'root' })
export class Organizations {
  private readonly api = inject(OrganizationsService);
  private readonly session = inject(Session);

  private readonly mine = signal<UserOrganization[]>([]);
  /** All organizations the user belongs to, with the user's role in each. */
  readonly all = this.mine.asReadonly();
  private readonly listed = signal(false);
  /**
   * Whether `all` holds the full list from the server, not only an organization just created,
   * e.g. after a reload on the page that creates one.
   */
  readonly loaded = this.listed.asReadonly();

  /** The organization this tab works in, with the user's role and permissions there. */
  readonly current = computed(
    () =>
      this.mine().find((organization) => organization.id === this.session.organizationId()) ?? null,
  );

  private readonly recentIds = signal(readRecent());
  /** The user's organizations, the one worked in last first. */
  readonly recent = computed(() =>
    this.recentIds()
      .map((id) => this.mine().find((organization) => organization.id === id))
      .filter((organization) => organization !== undefined),
  );

  constructor() {
    // Remembered per browser, so the organizations a user switches between stay at hand after a
    // reload. Only ids: another account in this browser sees none of them unless it is a member.
    effect(() => {
      const id = this.current()?.id;
      if (id) {
        untracked(() => {
          const ids = [id, ...this.recentIds().filter((other) => other !== id)].slice(
            0,
            RECENT_KEPT,
          );
          this.recentIds.set(ids);
          writeRecent(ids);
        });
      }
    });
    // Names, roles and permissions of one account do not stay in memory for the next one.
    effect(() => {
      if (!this.session.authenticated()) {
        this.mine.set([]);
        this.listed.set(false);
      }
    });
  }

  /**
   * Works in one of the user's organizations, keeping the selected one if the user is still a
   * member there. False if the user has none yet.
   */
  async selectAny(): Promise<boolean> {
    const organizations = await firstValueFrom(this.api.listOrganizations());
    this.mine.set(organizations);
    this.listed.set(true);
    const selected = this.session.organizationId();
    if (organizations.some((organization) => organization.id === selected)) {
      return true;
    }
    if (organizations.length === 0) {
      return false;
    }
    await this.session.selectOrganization(organizations[0].id);
    return true;
  }

  /** Creates an organization with the user as its owner. */
  async create(name: string): Promise<UserOrganization> {
    const organization = await firstValueFrom(this.api.createOrganization({ name }));
    this.mine.update((organizations) => [...organizations, organization]);
    return organization;
  }

  select(organization: UserOrganization): Promise<void> {
    return this.session.selectOrganization(organization.id);
  }
}

// Storage can be unavailable (private browsing, blocked site data); then the list starts empty.
function readRecent(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function writeRecent(ids: string[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(ids));
  } catch {
    // The order then lasts until the page is reloaded.
  }
}
