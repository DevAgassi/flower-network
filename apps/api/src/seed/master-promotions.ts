import {
  createCodesRequestSchema,
  promotionInputSchema,
} from '../pricing/promotions.contract.js';
import type { SeedServices } from './services.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A promotion with its codes; `codes` are normalized single codes. */
interface PromotionSeed {
  input: unknown;
  codes: { code: string; usageLimit?: number }[];
}

/**
 * Promotions with coupon codes (PRI-02), through `PromotionsAdmin`: percent
 * on the order, a fixed discount per unit on roses, free delivery over a
 * minimum, single-use codes, one inactive and one expired promotion. The
 * seed places no orders, so nothing is redeemed. Amounts are kopecks of the
 * seed currency. The single-use codes are fixed (not random) so a seed run
 * is repeatable.
 */
export async function createPromotions(
  services: SeedServices,
  /** Taxon path (`flowers.roses`) -> taxon id, from the catalog. */
  taxons: ReadonlyMap<string, string>,
  now: Date = new Date(),
): Promise<number> {
  const roses = taxons.get('flowers.roses');
  if (!roses) throw new Error('The seed catalog has no flowers.roses taxon');
  const seeds: PromotionSeed[] = [
    {
      input: {
        name: 'Spring 10%',
        description: '10% off the whole order',
        active: true,
        actions: [{ type: 'order_discount', percent: 10 }],
        rules: [],
      },
      codes: [{ code: 'SPRING10' }],
    },
    {
      input: {
        name: 'Roses -20 per stem',
        active: true,
        actions: [{ type: 'line_discount', amountPerUnit: '2000' }],
        rules: [{ type: 'taxon', taxonIds: [roses] }],
      },
      codes: [{ code: 'ROSES' }],
    },
    {
      input: {
        name: 'Free delivery over 1500',
        active: true,
        actions: [{ type: 'free_shipping' }],
        rules: [{ type: 'item_total', minAmount: '150000' }],
      },
      codes: [{ code: 'FREEDELIVERY' }],
    },
    {
      input: {
        name: 'Loyal customers, single use',
        active: true,
        usageLimit: 5,
        actions: [{ type: 'order_discount', amount: '30000' }],
        rules: [],
      },
      codes: [1, 2, 3, 4, 5].map((n) => ({
        code: `LOYAL-${String(n).padStart(4, '0')}`,
        usageLimit: 1,
      })),
    },
    {
      input: {
        name: 'Paused campaign',
        active: false,
        actions: [{ type: 'order_discount', percent: 15 }],
        rules: [],
      },
      codes: [{ code: 'PAUSED' }],
    },
    {
      input: {
        name: 'Winter sale (over)',
        active: true,
        startsAt: new Date(now.getTime() - 90 * DAY_MS).toISOString(),
        expiresAt: new Date(now.getTime() - 30 * DAY_MS).toISOString(),
        actions: [{ type: 'order_discount', percent: 20 }],
        rules: [],
      },
      codes: [{ code: 'WINTER20' }],
    },
  ];
  for (const seed of seeds) {
    const promotion = await services.promotions.create(
      promotionInputSchema.parse(seed.input),
    );
    for (const code of seed.codes) {
      await services.promotions.createCodes(
        promotion.id,
        createCodesRequestSchema.parse(code),
      );
    }
  }
  return seeds.length;
}
