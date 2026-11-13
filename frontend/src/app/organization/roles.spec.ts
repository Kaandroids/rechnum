import { UserOrganization } from '../api';
import { compareRoles, roleLabel } from './roles';

describe('roles', () => {
  it('sorts owners first and a role this client does not know last', () => {
    const roles = ['VIEWER', 'AUDITOR', 'OWNER', 'ADMIN'] as UserOrganization.RoleEnum[];

    expect([...roles].sort(compareRoles)).toEqual(['OWNER', 'ADMIN', 'VIEWER', 'AUDITOR']);
  });

  it('names a role this client does not know by its key', () => {
    expect(roleLabel('AUDITOR' as UserOrganization.RoleEnum)).toBe('AUDITOR');
    expect(roleLabel('VIEWER')).toBe('Read-only');
  });
});
