import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { OrganizationsService, UserOrganization } from '../api';
import { Session } from '../auth/session';

/** The user's organizations and the one this tab works in. */
@Injectable({ providedIn: 'root' })
export class Organizations {
  private readonly api = inject(OrganizationsService);
  private readonly session = inject(Session);

  private readonly mine = signal<UserOrganization[]>([]);

  /** The organization this tab works in, with the user's role and permissions there. */
  readonly current = computed(
    () =>
      this.mine().find((organization) => organization.id === this.session.organizationId()) ?? null,
  );

  constructor() {
    // Names, roles and permissions of one account do not stay in memory for the next one.
    effect(() => {
      if (!this.session.authenticated()) {
        this.mine.set([]);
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
