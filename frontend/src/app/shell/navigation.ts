import { Permission } from '../api';
import type { IconName } from '../ui/icons';

export interface NavItem {
  path: string;
  label: string;
  icon: IconName;
  /** Only users with this permission see the item, such as the members with MANAGE_MEMBERS. */
  permission?: Permission;
  /** Things waiting for the user, such as unchecked invoices; shown next to the label. */
  count?: number;
  /** Current only on its own path, not on the pages below it, like the overview on `/`. */
  exact?: boolean;
}

export interface NavGroup {
  /** Without a label, the group sits at the top, like the overview. */
  label?: string;
  items: NavItem[];
}

/**
 * The areas of an organization: the overview, then accounting and the organization. An area joins the list
 * with its first page, so the sidebar never leads to a page that does not exist yet.
 */
export const NAVIGATION: NavGroup[] = [
  {
    items: [{ path: '/', label: $localize`Overview`, icon: 'overview', exact: true }],
  },
  {
    label: $localize`Accounting`,
    items: [
      {
        path: '/inbox',
        label: $localize`Inbox`,
        icon: 'inbox',
        permission: 'VIEW_DOCUMENTS',
      },
      {
        path: '/invoices',
        label: $localize`Invoices`,
        icon: 'invoice',
        permission: 'VIEW_DOCUMENTS',
      },
      {
        // rechnum's standards and the organization's copies; every member sees them (#457).
        path: '/charts',
        label: $localize`Charts of accounts`,
        icon: 'chart',
      },
    ],
  },
  {
    label: $localize`Organization`,
    items: [
      {
        path: '/members',
        label: $localize`Members`,
        icon: 'members',
      },
      {
        path: '/audit-log',
        label: $localize`Audit log`,
        icon: 'auditLog',
        permission: 'VIEW_AUDIT_LOG',
      },
      {
        // Every member sees what holds; owners and admins change it (#386).
        path: '/settings',
        label: $localize`Settings`,
        icon: 'settings',
      },
    ],
  },
];

/** The groups as the user may see them; a group without visible items goes away. */
export function visibleGroups(groups: NavGroup[], permissions: readonly string[]): NavGroup[] {
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => !item.permission || permissions.includes(item.permission),
      ),
    }))
    .filter((group) => group.items.length > 0);
}
