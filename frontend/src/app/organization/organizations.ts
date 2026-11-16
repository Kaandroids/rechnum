import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  InvitationsService,
  MembersService,
  OrganizationsService,
  Permission,
  UserOrganization,
} from '../api';
import { BROWSER_STORAGE, BrowserStorage } from '../auth/browser-storage';
import { Session } from '../auth/session';
import { ROLES } from './roles';

const RECENT_KEY = 'rechnum.recent-organizations';
/** Most people switch between two or three organizations; the rest stays findable A–Z. */
const RECENT_KEPT = 3;

/** The user's organizations and the one this tab works in. */
@Injectable({ providedIn: 'root' })
export class Organizations {
  private readonly api = inject(OrganizationsService);
  private readonly invitations = inject(InvitationsService);
  private readonly members = inject(MembersService);
  private readonly session = inject(Session);
  private readonly storage = inject(BROWSER_STORAGE);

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

  /**
   * The roles the user may give or take away in the current organization, as the backend allows:
   * only owners touch the owner role (ADR 0022).
   */
  readonly grantableRoles = computed(() =>
    ROLES.filter((role) => role !== 'OWNER' || this.can('MANAGE_OWNERS')),
  );

  /**
   * Whether the user has the permission in the current organization. The list of permissions is
   * open (ADR 0026): asking through the generated type keeps a misspelt or removed one a compile error.
   */
  can(permission: Permission): boolean {
    return this.current()?.permissions.includes(permission) ?? false;
  }

  private readonly recentIds = signal<string[]>([]);
  /** The user's organizations, the one worked in last first. */
  readonly recent = computed(() =>
    this.recentIds()
      .map((id) => this.mine().find((organization) => organization.id === id))
      .filter((organization) => organization !== undefined),
  );

  constructor() {
    // Remembered per browser for the user who signed in last, so the organizations they switch
    // between stay at hand after a reload. Another account signing in on a shared computer starts
    // empty and replaces it: it never sees which clients the previous user worked on.
    effect(() => {
      const user = this.session.userId();
      untracked(() => this.recentIds.set(user ? readRecent(this.storage, user) : []));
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
   * Forgets the recently opened organizations in this browser, when the user signs out: the ids
   * point to the user and their clients (GDPR), and nothing needs them once the user has left. A
   * session that only expires keeps them for the next sign-in.
   */
  forgetRecent(): void {
    this.recentIds.set([]);
    try {
      this.storage.local().removeItem(RECENT_KEY);
    } catch {
      // Storage was unavailable, so nothing was written either.
    }
  }

  /**
   * Works in one of the user's organizations, keeping the selected one if the user is still a
   * member there, else the one worked in last. False if the user has none yet.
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
    // A new tab, or one that lost its organization, starts where the user worked last (ADR 0019),
    // as stored: another tab may have switched since this one read it.
    const user = this.session.userId();
    const last =
      (user ? readRecent(this.storage, user) : [])
        .map((id) => organizations.find((organization) => organization.id === id))
        .find((organization) => organization !== undefined) ?? organizations[0];
    await this.selectAndRemember(last.id);
    return true;
  }

  /** Creates an organization with the user as its owner. */
  async create(name: string): Promise<UserOrganization> {
    const organization = await firstValueFrom(this.api.createOrganization({ name }));
    this.mine.update((organizations) => [...organizations, organization]);
    return organization;
  }

  /**
   * Leaves the organization this tab works in (#180). The shell then works in another of the
   * user's, or offers to create one, as when an organization goes away. The last owner cannot
   * leave: the backend refuses with 409.
   */
  async leaveCurrent(): Promise<void> {
    const left = this.session.organizationId();
    await firstValueFrom(this.members.leaveOrganization());
    this.mine.update((organizations) => organizations.filter(({ id }) => id !== left));
    await this.session.leaveOrganization();
  }

  /** Accepts an invitation (#184): the backend checks that it is for the signed-in account. */
  async join(token: string): Promise<UserOrganization> {
    const user = this.session.userId();
    const organization = await firstValueFrom(this.invitations.acceptInvitation({ token }));
    // Signed out or in as someone else meanwhile: the list belongs to that session now.
    if (this.session.userId() !== user) {
      throw new Error('The session changed while joining');
    }
    this.mine.update((organizations) => [...organizations, organization]);
    return organization;
  }

  select(organization: UserOrganization): Promise<void> {
    return this.selectAndRemember(organization.id);
  }

  /**
   * Only a selection counts as worked in, not a reload that restores a tab's organization: an old
   * tab reloaded would otherwise push its organization ahead of the one the user works in.
   */
  private async selectAndRemember(organizationId: string): Promise<void> {
    await this.session.selectOrganization(organizationId);
    const user = this.session.userId();
    if (user && this.session.organizationId() === organizationId) {
      // From storage, not memory: another tab may have switched since this one read it.
      const ids = [
        organizationId,
        ...readRecent(this.storage, user).filter((id) => id !== organizationId),
      ];
      this.recentIds.set(ids.slice(0, RECENT_KEPT));
      writeRecent(this.storage, user, this.recentIds());
    }
  }
}

interface StoredRecent {
  user: string;
  ids: string[];
}

// Storage can be unavailable (private browsing, blocked site data); then the list starts empty.
function readRecent(storage: BrowserStorage, user: string): string[] {
  try {
    const stored = JSON.parse(storage.local().getItem(RECENT_KEY) ?? 'null') as StoredRecent | null;
    if (stored?.user !== user || !Array.isArray(stored.ids)) {
      return [];
    }
    return stored.ids.filter((id) => typeof id === 'string');
  } catch {
    return [];
  }
}

function writeRecent(storage: BrowserStorage, user: string, ids: string[]) {
  try {
    storage.local().setItem(RECENT_KEY, JSON.stringify({ user, ids } satisfies StoredRecent));
  } catch {
    // The order then lasts until the page is reloaded.
  }
}
