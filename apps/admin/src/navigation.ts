import type { ApiSchemas } from '@flower/api-client';
import {
  Activity,
  CalendarHeart,
  Megaphone,
  ArrowLeftRight,
  Banknote,
  BookOpen,
  Boxes,
  ChartColumn,
  ClipboardCheck,
  ClipboardList,
  Contact,
  FileText,
  Flower2,
  FolderTree,
  House,
  Newspaper,
  SlidersHorizontal,
  Package,
  ReceiptText,
  PackageMinus,
  PackagePlus,
  Undo2,
  Settings,
  ShoppingCart,
  Store,
  TicketPercent,
  Truck,
  Users,
  Vault,
  type LucideIcon,
} from 'lucide-react';

export type Permission = ApiSchemas['Permission'];

export interface NavItem {
  to:
    | '/'
    | '/analytics'
    | '/pos'
    | '/pos/shifts'
    | '/orders'
    | '/fiscal'
    | '/products'
    | '/taxonomies'
    | '/option-types'
    | '/promotions'
    | '/pages'
    | '/articles'
    | '/news'
    | '/holidays'
    | '/locations'
    | '/stock'
    | '/stock-transfers'
    | '/stock-counts'
    | '/write-offs'
    | '/returns'
    | '/refunds'
    | '/customers'
    | '/assemblies'
    | '/goods-receipts'
    | '/suppliers'
    | '/staff'
    | '/settings'
    | '/monitoring'
    | '/docs';
  /** Key inside the `nav` namespace of the catalog. */
  labelKey:
    | 'home'
    | 'analytics'
    | 'pos'
    | 'posShifts'
    | 'orders'
    | 'fiscal'
    | 'products'
    | 'categories'
    | 'options'
    | 'promotions'
    | 'pages'
    | 'articles'
    | 'news'
    | 'holidays'
    | 'locations'
    | 'stock'
    | 'stockTransfers'
    | 'stockCounts'
    | 'writeOffs'
    | 'returns'
    | 'refunds'
    | 'customers'
    | 'assemblies'
    | 'goodsReceipts'
    | 'suppliers'
    | 'staff'
    | 'settings'
    | 'monitoring'
    | 'docs';
  /** Key inside the `home` namespace: the card description of the section. Not set for Home itself. */
  descriptionKey?:
    | 'descriptions.analytics'
    | 'descriptions.pos'
    | 'descriptions.posShifts'
    | 'descriptions.orders'
    | 'descriptions.fiscal'
    | 'descriptions.products'
    | 'descriptions.categories'
    | 'descriptions.options'
    | 'descriptions.promotions'
    | 'descriptions.pages'
    | 'descriptions.articles'
    | 'descriptions.news'
    | 'descriptions.holidays'
    | 'descriptions.locations'
    | 'descriptions.stock'
    | 'descriptions.stockTransfers'
    | 'descriptions.stockCounts'
    | 'descriptions.writeOffs'
    | 'descriptions.returns'
    | 'descriptions.refunds'
    | 'descriptions.customers'
    | 'descriptions.assemblies'
    | 'descriptions.goodsReceipts'
    | 'descriptions.suppliers'
    | 'descriptions.staff'
    | 'descriptions.settings'
    | 'descriptions.monitoring'
    | 'descriptions.docs';
  icon: LucideIcon;
  /** Items without a permission are shown to every signed-in user. */
  permission?: Permission;
  /**
   * The section's guide: a document path relative to docs/ without `.md`.
   * Its pages show a Help button when the user may read the guide.
   */
  guide?: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', labelKey: 'home', icon: House },
  {
    to: '/analytics',
    labelKey: 'analytics',
    descriptionKey: 'descriptions.analytics',
    icon: ChartColumn,
    permission: 'analytics:read',
    guide: 'modules/analytics/guides/owner-dashboard',
  },
  {
    to: '/pos',
    labelKey: 'pos',
    descriptionKey: 'descriptions.pos',
    icon: ShoppingCart,
    permission: 'pos:sell',
    guide: 'modules/pos/guides/quick-sale',
  },
  {
    to: '/pos/shifts',
    labelKey: 'posShifts',
    descriptionKey: 'descriptions.posShifts',
    icon: Vault,
    permission: 'pos:shifts',
    guide: 'modules/pos/guides/cash-shifts',
  },
  {
    to: '/orders',
    labelKey: 'orders',
    descriptionKey: 'descriptions.orders',
    icon: ClipboardList,
    permission: 'orders:read',
    guide: 'modules/orders/guides/orders-screen',
  },
  {
    to: '/fiscal',
    labelKey: 'fiscal',
    descriptionKey: 'descriptions.fiscal',
    icon: ReceiptText,
    permission: 'fiscal:read',
    guide: 'modules/fiscal/guides/fiscal-documents',
  },
  {
    to: '/products',
    labelKey: 'products',
    descriptionKey: 'descriptions.products',
    icon: Package,
    permission: 'catalog:manage',
    guide: 'modules/catalog/guides/products',
  },
  {
    to: '/taxonomies',
    labelKey: 'categories',
    descriptionKey: 'descriptions.categories',
    icon: FolderTree,
    permission: 'catalog:manage',
    guide: 'modules/catalog/guides/categories',
  },
  {
    to: '/option-types',
    labelKey: 'options',
    descriptionKey: 'descriptions.options',
    icon: SlidersHorizontal,
    permission: 'catalog:manage',
    guide: 'modules/catalog/guides/options',
  },
  {
    to: '/promotions',
    labelKey: 'promotions',
    descriptionKey: 'descriptions.promotions',
    icon: TicketPercent,
    permission: 'promotions:manage',
    guide: 'modules/pricing/guides/promotions',
  },
  {
    to: '/pages',
    labelKey: 'pages',
    descriptionKey: 'descriptions.pages',
    icon: FileText,
    permission: 'content:manage',
    guide: 'modules/content/guides/pages',
  },
  {
    to: '/articles',
    labelKey: 'articles',
    descriptionKey: 'descriptions.articles',
    icon: Newspaper,
    permission: 'content:manage',
    guide: 'modules/content/guides/articles',
  },
  {
    to: '/news',
    labelKey: 'news',
    descriptionKey: 'descriptions.news',
    icon: Megaphone,
    permission: 'content:manage',
    guide: 'modules/content/guides/news',
  },
  {
    to: '/holidays',
    labelKey: 'holidays',
    descriptionKey: 'descriptions.holidays',
    icon: CalendarHeart,
    permission: 'content:manage',
    guide: 'modules/content/guides/holidays',
  },
  {
    to: '/locations',
    labelKey: 'locations',
    descriptionKey: 'descriptions.locations',
    icon: Store,
    permission: 'locations:manage',
    guide: 'modules/locations/guides/locations',
  },
  {
    to: '/stock',
    labelKey: 'stock',
    descriptionKey: 'descriptions.stock',
    icon: Boxes,
    permission: 'inventory:read',
    guide: 'modules/inventory/guides/stock',
  },
  {
    to: '/stock-transfers',
    labelKey: 'stockTransfers',
    descriptionKey: 'descriptions.stockTransfers',
    icon: ArrowLeftRight,
    permission: 'inventory:read',
    guide: 'modules/inventory/guides/transfers',
  },
  {
    to: '/stock-counts',
    labelKey: 'stockCounts',
    descriptionKey: 'descriptions.stockCounts',
    icon: ClipboardCheck,
    permission: 'inventory:read',
    guide: 'modules/inventory/guides/counts',
  },
  {
    to: '/write-offs',
    labelKey: 'writeOffs',
    descriptionKey: 'descriptions.writeOffs',
    icon: PackageMinus,
    permission: 'inventory:read',
    guide: 'modules/inventory/guides/write-offs',
  },
  {
    to: '/returns',
    labelKey: 'returns',
    descriptionKey: 'descriptions.returns',
    icon: Undo2,
    permission: 'orders:read',
    guide: 'modules/orders/guides/returns',
  },
  {
    to: '/refunds',
    labelKey: 'refunds',
    descriptionKey: 'descriptions.refunds',
    icon: Banknote,
    permission: 'orders:read',
    guide: 'modules/payments/guides/refunds',
  },
  {
    to: '/customers',
    labelKey: 'customers',
    descriptionKey: 'descriptions.customers',
    icon: Contact,
    permission: 'customers:read',
    guide: 'modules/customers/guides/customers-screen',
  },
  {
    to: '/assemblies',
    labelKey: 'assemblies',
    descriptionKey: 'descriptions.assemblies',
    icon: Flower2,
    permission: 'inventory:read',
    guide: 'modules/inventory/guides/assemblies',
  },
  {
    to: '/goods-receipts',
    labelKey: 'goodsReceipts',
    descriptionKey: 'descriptions.goodsReceipts',
    icon: PackagePlus,
    permission: 'procurement:read',
    guide: 'modules/procurement/guides/goods-receipts',
  },
  {
    to: '/suppliers',
    labelKey: 'suppliers',
    descriptionKey: 'descriptions.suppliers',
    icon: Truck,
    permission: 'procurement:read',
    guide: 'modules/procurement/guides/suppliers',
  },
  {
    to: '/staff',
    labelKey: 'staff',
    descriptionKey: 'descriptions.staff',
    icon: Users,
    permission: 'staff:read',
    guide: 'modules/admin-ui/guides/staff',
  },
  {
    to: '/settings',
    labelKey: 'settings',
    descriptionKey: 'descriptions.settings',
    icon: Settings,
    permission: 'settings:manage',
    guide: 'modules/platform/guides/owner-settings',
  },
  {
    to: '/monitoring',
    labelKey: 'monitoring',
    descriptionKey: 'descriptions.monitoring',
    icon: Activity,
    permission: 'monitoring:read',
    guide: 'modules/platform/guides/monitoring',
  },
  {
    to: '/docs',
    labelKey: 'docs',
    descriptionKey: 'descriptions.docs',
    icon: BookOpen,
    guide: 'modules/admin-ui/guides/docs',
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

/** The section a URL belongs to (`/goods-receipts/new` -> Goods receipts); undefined for Home and unknown URLs. The longest match wins (`/pos/shifts` is Shifts, not POS). */
export function sectionOf(
  pathname: string,
  items: readonly NavItem[] = NAV_ITEMS,
): NavItem | undefined {
  return items
    .filter(
      (item) =>
        item.to !== '/' &&
        (pathname === item.to || pathname.startsWith(`${item.to}/`)),
    )
    .sort((a, b) => b.to.length - a.to.length)[0];
}
