import type { ApiSchemas } from '@flower/api-client';
import type { Permission } from '#/navigation';

export type StockMovementType = ApiSchemas['StockMovementType'];
export type StockSourceType = ApiSchemas['StockSourceType'];

// `satisfies Record<...>` makes a new API enum value a type error here until
// it gets a label key (`stock.movementTypes.*`, `stock.sourceTypes.*`).
const MOVEMENT_TYPE_SET = {
  receipt: true,
  sale_online: true,
  sale_pos: true,
  return: true,
  write_off: true,
  transfer_out: true,
  transfer_in: true,
  transfer_loss: true,
  assembly_consume: true,
  assembly_produce: true,
  count_adjustment: true,
} satisfies Record<StockMovementType, true>;

const SOURCE_TYPE_SET = {
  goods_receipt: true,
  order: true,
  stock_transfer: true,
  stock_count: true,
  return: true,
  write_off: true,
  assembly: true,
} satisfies Record<StockSourceType, true>;

export const MOVEMENT_TYPES = Object.keys(
  MOVEMENT_TYPE_SET,
) as StockMovementType[];
export const SOURCE_TYPES = Object.keys(SOURCE_TYPE_SET) as StockSourceType[];

/** Signed quantity of a movement: `+5`, `−3` (U+2212 minus). */
export function formatSignedQty(qty: number): string {
  return qty > 0 ? `+${qty}` : qty < 0 ? `\u2212${-qty}` : '0';
}

export type SourceLink =
  | { to: '/goods-receipts/$id'; params: { id: string } }
  | { to: '/stock-transfers/$id'; params: { id: string } }
  | { to: '/stock-counts/$id'; params: { id: string } }
  | { to: '/write-offs/$id'; params: { id: string } }
  | { to: '/assemblies/$id'; params: { id: string } };

/**
 * Where a batch or movement source opens. Goods receipts, transfers,
 * counts, write-offs and assemblies have a screen, each for users who may read it; null means plain text.
 */
export function sourceHref(
  source: { type: StockSourceType; id: string },
  permissions: readonly Permission[],
): SourceLink | null {
  const params = { id: source.id };
  if (
    source.type === 'goods_receipt' &&
    permissions.includes('procurement:read')
  ) {
    return { to: '/goods-receipts/$id', params };
  }
  if (
    source.type === 'stock_transfer' &&
    permissions.includes('inventory:read')
  ) {
    return { to: '/stock-transfers/$id', params };
  }
  if (source.type === 'stock_count' && permissions.includes('inventory:read')) {
    return { to: '/stock-counts/$id', params };
  }
  if (source.type === 'write_off' && permissions.includes('inventory:read')) {
    return { to: '/write-offs/$id', params };
  }
  if (source.type === 'assembly' && permissions.includes('inventory:read')) {
    return { to: '/assemblies/$id', params };
  }
  return null;
}
