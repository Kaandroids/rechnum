import { Permission } from '../api';

export interface NavItem {
  path: string;
  label: string;
  /** Path data of a 16×16 outline icon. */
  icon: string;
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
    items: [
      { path: '/', label: $localize`Overview`, icon: 'M2.5 7.5L8 3l5.5 4.5V13h-11z', exact: true },
    ],
  },
  {
    label: $localize`Accounting`,
    items: [
      {
        path: '/inbox',
        label: $localize`Inbox`,
        icon: 'M2.5 9.5h3l1 1.5h3l1-1.5h3M2.5 9.5L4 3.5h8l1.5 6V13h-11z',
        permission: 'VIEW_DOCUMENTS',
      },
    ],
  },
  {
    label: $localize`Organization`,
    items: [
      {
        path: '/members',
        label: $localize`Members`,
        icon: 'M6 7.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM1.5 13.5c.5-2.5 2.3-4 4.5-4s4 1.5 4.5 4M11 2.8a2.5 2.5 0 010 4.5M12.5 9.8c1 .6 1.8 1.9 2 3.7',
      },
      {
        path: '/audit-log',
        label: $localize`Audit log`,
        icon: 'M4 2.5h6l2.5 2.5v8.5h-8.5zM6.5 7h4M6.5 9.5h4M6.5 12h2.5',
        permission: 'VIEW_AUDIT_LOG',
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
