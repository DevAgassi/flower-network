import type { PosProductLike } from './ticket';

/** Mirrors the bouquet limits of apps/api/src/pos/pos.contract.ts. */
export const MAX_BOUQUETS = 20;
export const MAX_BOUQUET_QTY = 100;
export const MAX_BOUQUET_NAME = 100;
export const MAX_BOUQUET_COMPONENTS = 50;
export const MAX_COMPONENT_QTY = 1000;

/** One component of a custom bouquet: a catalog variant, `qty` pieces per bouquet. */
export interface BouquetComponent {
  variantId: string;
  productName: string;
  label: string[];
  sku: string;
  /** Minor units. */
  unitPrice: bigint;
  qty: number;
  /** What the store can sell, as of the last search or stock answer. */
  availableQty: number;
}

/** A bouquet being built, before it becomes a ticket line. */
export interface BouquetDraft {
  name: string;
  /** Number of such bouquets. */
  qty: number;
  components: readonly BouquetComponent[];
  /** The florist's work on one bouquet, minor units; absent = no fee (POS-06). */
  fee?: bigint;
}

function maxComponentQty(availableQty: number): number {
  return Math.min(availableQty, MAX_COMPONENT_QTY);
}

/** Price of one bouquet: the sum of component price × pieces. Bigint, never a JS number. */
export function bouquetUnitPrice(
  components: readonly BouquetComponent[],
): bigint {
  return components.reduce((sum, c) => sum + c.unitPrice * BigInt(c.qty), 0n);
}

/** Price of the bouquets of a draft or line: one bouquet × how many. */
export function bouquetTotal(draft: Pick<BouquetDraft, 'qty' | 'components'>) {
  return bouquetUnitPrice(draft.components) * BigInt(draft.qty);
}

/**
 * One more piece of the product in the bouquet: a new component or +1 on its
 * component. Never above the available quantity or the component limits; the
 * same array comes back when nothing can be added.
 */
export function addComponent(
  components: readonly BouquetComponent[],
  product: PosProductLike,
): readonly BouquetComponent[] {
  const existing = components.find((c) => c.variantId === product.variantId);
  if (existing) {
    if (existing.qty + 1 > maxComponentQty(product.availableQty)) {
      return existing.availableQty === product.availableQty
        ? components
        : components.map((c) =>
            c === existing ? { ...c, availableQty: product.availableQty } : c,
          );
    }
    return components.map((c) =>
      c === existing
        ? { ...c, qty: c.qty + 1, availableQty: product.availableQty }
        : c,
    );
  }
  if (
    components.length >= MAX_BOUQUET_COMPONENTS ||
    maxComponentQty(product.availableQty) < 1
  ) {
    return components;
  }
  return [
    ...components,
    {
      variantId: product.variantId,
      productName: product.productName,
      label: product.label,
      sku: product.sku,
      unitPrice: BigInt(product.unitPrice),
      qty: 1,
      availableQty: product.availableQty,
    },
  ];
}

/** Changes the pieces of a component by `delta`, kept between 1 and the available quantity. */
export function changeComponentQty(
  components: readonly BouquetComponent[],
  variantId: string,
  delta: number,
): readonly BouquetComponent[] {
  return components.map((c) => {
    if (c.variantId !== variantId) return c;
    const qty = Math.max(
      1,
      Math.min(c.qty + delta, maxComponentQty(c.availableQty)),
    );
    return qty === c.qty ? c : { ...c, qty };
  });
}

export function removeComponent(
  components: readonly BouquetComponent[],
  variantId: string,
): readonly BouquetComponent[] {
  return components.filter((c) => c.variantId !== variantId);
}

/** Bouquets of a line, kept between 1 and the limit. */
export function clampBouquetQty(qty: number): number {
  return Math.max(1, Math.min(Math.trunc(qty), MAX_BOUQUET_QTY));
}

/** A draft the ticket accepts: a name and at least one component. */
export function isDraftReady(draft: BouquetDraft): boolean {
  const name = draft.name.trim();
  return (
    name.length >= 1 &&
    name.length <= MAX_BOUQUET_NAME &&
    draft.components.length >= 1
  );
}
