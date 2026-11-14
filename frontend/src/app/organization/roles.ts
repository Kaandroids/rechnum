import { UserOrganization } from '../api';

/** The role as the user reads it, such as in the organization switcher. */
export function roleLabel(role: UserOrganization.RoleEnum): string {
  switch (role) {
    case 'OWNER':
      return $localize`Owner`;
    case 'ADMIN':
      return $localize`Administrator`;
    case 'ACCOUNTANT':
      return $localize`Accountant`;
    case 'VIEWER':
      return $localize`Read-only`;
    default:
      // A role the backend added before this client was rebuilt: its name beats an empty cell.
      return role;
  }
}

/** Every role, owners first, as the ones who answer for the organization; then by what it may do. */
export const ROLES: readonly UserOrganization.RoleEnum[] = [
  'OWNER',
  'ADMIN',
  'ACCOUNTANT',
  'VIEWER',
];

/** What a role may do, said wherever it is chosen or offered. */
export function roleHint(role: UserOrganization.RoleEnum): string {
  switch (role) {
    case 'OWNER':
      return $localize`Everything, including making and removing owners.`;
    case 'ADMIN':
      return $localize`Change the organization's details, invite and manage members.`;
    case 'ACCOUNTANT':
      return $localize`Work with invoices.`;
    case 'VIEWER':
      return $localize`See the organization and its members.`;
    default:
      return '';
  }
}

/** Sorts by role in that order; a role this client does not know yet goes last. */
export function compareRoles(a: UserOrganization.RoleEnum, b: UserOrganization.RoleEnum): number {
  return rank(a) - rank(b);
}

function rank(role: UserOrganization.RoleEnum): number {
  const index = ROLES.indexOf(role);
  return index === -1 ? ROLES.length : index;
}
