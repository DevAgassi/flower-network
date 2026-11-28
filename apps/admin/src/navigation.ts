import type { ApiSchemas } from '@flower/api-client';
import { House, Users, type LucideIcon } from 'lucide-react';

export type Permission = ApiSchemas['Permission'];

export interface NavItem {
  to: '/' | '/staff';
  /** Key inside the `nav` namespace of the catalog. */
  labelKey: 'home' | 'staff';
  icon: LucideIcon;
  /** Items without a permission are shown to every signed-in user. */
  permission?: Permission;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', labelKey: 'home', icon: House },
  { to: '/staff', labelKey: 'staff', icon: Users, permission: 'staff:read' },
];

/** Items the user may open. Convenience only: the API enforces every permission. */
export function visibleNavItems(
  permissions: readonly Permission[],
  items: readonly NavItem[] = NAV_ITEMS,
): NavItem[] {
  return items.filter(
    (item) => !item.permission || permissions.includes(item.permission),
  );
}
