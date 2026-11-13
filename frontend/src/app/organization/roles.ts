import { UserOrganization } from '../api';

/** The role as the user reads it, here and in the members list. */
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
  }
}
