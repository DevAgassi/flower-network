import type { ApiSchemas } from '@flower/api-client';
import {
  ArrowLeftRight,
  Boxes,
  ClipboardCheck,
  Flower2,
  FolderTree,
  House,
  SlidersHorizontal,
  Package,
  PackageMinus,
  PackagePlus,
  Settings,
  Store,
  Truck,
  Users,
  type LucideIcon,
} from 'lucide-react';

export type Permission = ApiSchemas['Permission'];

export interface NavItem {
  to:
    | '/'
    | '/products'
    | '/taxonomies'
    | '/option-types'
    | '/locations'
    | '/stock'
    | '/stock-transfers'
    | '/stock-counts'
    | '/write-offs'
    | '/assemblies'
    | '/goods-receipts'
    | '/suppliers'
    | '/staff'
    | '/settings';
  /** Key inside the `nav` namespace of the catalog. */
  labelKey:
    | 'home'
    | 'products'
    | 'categories'
    | 'options'
    | 'locations'
    | 'stock'
    | 'stockTransfers'
    | 'stockCounts'
    | 'writeOffs'
    | 'assemblies'
    | 'goodsReceipts'
    | 'suppliers'
    | 'staff'
    | 'settings';
  /** Key inside the `home` namespace: the card description of the section. Not set for Home itself. */
  descriptionKey?:
    | 'descriptions.products'
    | 'descriptions.categories'
    | 'descriptions.options'
    | 'descriptions.locations'
    | 'descriptions.stock'
    | 'descriptions.stockTransfers'
    | 'descriptions.stockCounts'
    | 'descriptions.writeOffs'
    | 'descriptions.assemblies'
    | 'descriptions.goodsReceipts'
    | 'descriptions.suppliers'
    | 'descriptions.staff'
    | 'descriptions.settings';
  icon: LucideIcon;
  /** Items without a permission are shown to every signed-in user. */
  permission?: Permission;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', labelKey: 'home', icon: House },
  {
    to: '/products',
    labelKey: 'products',
    descriptionKey: 'descriptions.products',
    icon: Package,
    permission: 'catalog:manage',
  },
  {
    to: '/taxonomies',
    labelKey: 'categories',
    descriptionKey: 'descriptions.categories',
    icon: FolderTree,
    permission: 'catalog:manage',
  },
  {
    to: '/option-types',
    labelKey: 'options',
    descriptionKey: 'descriptions.options',
    icon: SlidersHorizontal,
    permission: 'catalog:manage',
  },
  {
    to: '/locations',
    labelKey: 'locations',
    descriptionKey: 'descriptions.locations',
    icon: Store,
    permission: 'locations:manage',
  },
  {
    to: '/stock',
    labelKey: 'stock',
    descriptionKey: 'descriptions.stock',
    icon: Boxes,
    permission: 'inventory:read',
  },
  {
    to: '/stock-transfers',
    labelKey: 'stockTransfers',
    descriptionKey: 'descriptions.stockTransfers',
    icon: ArrowLeftRight,
    permission: 'inventory:read',
  },
  {
    to: '/stock-counts',
    labelKey: 'stockCounts',
    descriptionKey: 'descriptions.stockCounts',
    icon: ClipboardCheck,
    permission: 'inventory:read',
  },
  {
    to: '/write-offs',
    labelKey: 'writeOffs',
    descriptionKey: 'descriptions.writeOffs',
    icon: PackageMinus,
    permission: 'inventory:read',
  },
  {
    to: '/assemblies',
    labelKey: 'assemblies',
    descriptionKey: 'descriptions.assemblies',
    icon: Flower2,
    permission: 'inventory:read',
  },
  {
    to: '/goods-receipts',
    labelKey: 'goodsReceipts',
    descriptionKey: 'descriptions.goodsReceipts',
    icon: PackagePlus,
    permission: 'procurement:read',
  },
  {
    to: '/suppliers',
    labelKey: 'suppliers',
    descriptionKey: 'descriptions.suppliers',
    icon: Truck,
    permission: 'procurement:read',
  },
  {
    to: '/staff',
    labelKey: 'staff',
    descriptionKey: 'descriptions.staff',
    icon: Users,
    permission: 'staff:read',
  },
  {
    to: '/settings',
    labelKey: 'settings',
    descriptionKey: 'descriptions.settings',
    icon: Settings,
    permission: 'settings:manage',
  },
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
