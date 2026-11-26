import { NAVIGATION, NavGroup, visibleGroups } from './navigation';

describe('visibleGroups', () => {
  const groups: NavGroup[] = [
    { items: [{ path: '/', label: 'Overview', icon: 'overview' }] },
    {
      label: 'Organisation',
      items: [
        { path: '/members', label: 'Members', icon: 'overview' },
        { path: '/log', label: 'Audit log', icon: 'overview', permission: 'MANAGE_OWNERS' },
      ],
    },
    {
      label: 'Owners',
      items: [{ path: '/owners', label: 'Owners', icon: 'overview', permission: 'MANAGE_OWNERS' }],
    },
  ];

  it('shows items that need a permission only to users who have it', () => {
    const labels = (permissions: Parameters<typeof visibleGroups>[1]) =>
      visibleGroups(groups, permissions).flatMap((group) => group.items.map((item) => item.label));

    expect(labels(['MANAGE_OWNERS'])).toEqual(['Overview', 'Members', 'Audit log', 'Owners']);
    expect(labels([])).toEqual(['Overview', 'Members']);
  });

  it('drops a group with nothing left to show', () => {
    expect(visibleGroups(groups, []).map((group) => group.label)).toEqual([
      undefined,
      'Organisation',
    ]);
  });

  // Owners and admins read the log (ADR 0024); the backend checks it on every request as well.
  it('leads to the audit log only those who may read it', () => {
    const paths = (permissions: string[]) =>
      visibleGroups(NAVIGATION, permissions).flatMap((group) =>
        group.items.map((item) => item.path),
      );

    expect(paths(['VIEW_ORGANIZATION', 'VIEW_AUDIT_LOG'])).toContain('/audit-log');
    expect(paths(['VIEW_ORGANIZATION'])).not.toContain('/audit-log');
  });

  // Every member sees what holds (#386); owners and admins change it on the page.
  it('leads every member to the settings', () => {
    const paths = visibleGroups(NAVIGATION, ['VIEW_ORGANIZATION']).flatMap((group) =>
      group.items.map((item) => item.path),
    );

    expect(paths).toContain('/settings');
  });

  // Every member views documents today (ADR 0031); the item follows the permission, not the role.
  it('leads to the inbox those who may view documents', () => {
    const paths = (permissions: string[]) =>
      visibleGroups(NAVIGATION, permissions).flatMap((group) =>
        group.items.map((item) => item.path),
      );

    expect(paths(['VIEW_ORGANIZATION', 'VIEW_DOCUMENTS'])).toContain('/inbox');
    expect(paths(['VIEW_ORGANIZATION'])).not.toContain('/inbox');
  });
});
