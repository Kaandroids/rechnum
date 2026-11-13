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

/** Owners first, as the ones who answer for the organization; then by what a role may do. */
const ROLE_ORDER: UserOrganization.RoleEnum[] = ['OWNER', 'ADMIN', 'ACCOUNTANT', 'VIEWER'];

/** Sorts by role in that order; a role this client does not know yet goes last. */
export function compareRoles(a: UserOrganization.RoleEnum, b: UserOrganization.RoleEnum): number {
  return rank(a) - rank(b);
}

function rank(role: UserOrganization.RoleEnum): number {
  const index = ROLE_ORDER.indexOf(role);
  return index === -1 ? ROLE_ORDER.length : index;
}
