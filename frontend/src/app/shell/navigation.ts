import { UserOrganization } from '../api';

export interface NavItem {
  path: string;
  label: string;
  /** Path data of a 16×16 outline icon. */
  icon: string;
  /** Only users with this permission see the item, such as the members with MANAGE_MEMBERS. */
  permission?: UserOrganization.PermissionsEnum;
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
];

/** The groups as the user may see them; a group without visible items goes away. */
export function visibleGroups(
  groups: NavGroup[],
  permissions: readonly UserOrganization.PermissionsEnum[],
): NavGroup[] {
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => !item.permission || permissions.includes(item.permission),
      ),
    }))
    .filter((group) => group.items.length > 0);
}
