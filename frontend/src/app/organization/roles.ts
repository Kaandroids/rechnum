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
  }
}
