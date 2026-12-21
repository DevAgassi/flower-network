import { z } from 'zod';
import { writeOffReason } from '../inventory/inventory.schema.js';
import { moneyAmount } from '../openapi/money.contract.js';
import { orderChannel } from '../orders/orders.schema.js';

/** Longest period of one dashboard request, in business days. */
export const MAX_DASHBOARD_DAYS = 366;

/** Length of the default period (ending today), in business days. */
export const DEFAULT_DASHBOARD_DAYS = 30;

/** How many variants each top list holds. */
export const TOP_VARIANTS_LIMIT = 10;

/**
 * Reasons of `mv_daily_location_waste`: the write-off reasons, `returned` (a
 * returned piece that is written off), `transfer_loss` and `count_shortage`.
 */
export const WASTE_REASONS = [
  ...writeOffReason.enumValues,
  'returned',
  'transfer_loss',
  'count_shortage',
] as const;
export type WasteReason = (typeof WASTE_REASONS)[number];

const businessDate = z.iso.date();

export const dashboardQuerySchema = z.object({
  from: businessDate.optional().meta({
    description: `First business day of the period (YYYY-MM-DD, network time zone); default ${DEFAULT_DASHBOARD_DAYS - 1} days before \`to\``,
  }),
  to: businessDate.optional().meta({
    description:
      'Last business day of the period, inclusive (YYYY-MM-DD); default today in the network time zone',
  }),
  locationId: z.uuid().optional().meta({
    description: 'Only this store; omit for every store the user may access',
  }),
});
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

export const orderChannelSchema = z
  .enum(orderChannel.enumValues)
  .meta({ id: 'AnalyticsChannel' });
export const wasteReasonSchema = z
  .enum(WASTE_REASONS)
  .meta({ id: 'WasteReason' });

/** Sales of a period, from the real-time rollup. */
const salesFields = {
  ordersCount: z
    .number()
    .int()
    .meta({ description: 'Orders whose sale was posted' }),
  itemsQty: z.number().int().meta({ description: 'Pieces sold' }),
  goodsRevenue: moneyAmount.meta({
    description: 'Goods after every discount (item total + adjustments)',
  }),
  shippingRevenue: moneyAmount.meta({
    description: 'Delivery charged; not part of the margin',
  }),
  cost: moneyAmount.meta({ description: 'FIFO cost of the sold goods' }),
};

/** Sales, returns, waste and the derived figures of a period. */
const figureFields = {
  ...salesFields,
  returnsCount: z.number().int().meta({ description: 'Returns received' }),
  returnedValue: moneyAmount.meta({
    description: 'Value of the received returns',
  }),
  returnedCost: moneyAmount.meta({
    description: 'Cost of the returned goods',
  }),
  wasteQty: z
    .number()
    .int()
    .meta({ description: 'Pieces that left stock unsold' }),
  wasteCost: moneyAmount.meta({ description: 'Batch cost of the waste' }),
  netRevenue: moneyAmount.meta({
    description: 'goodsRevenue - returnedValue',
  }),
  costOfSales: moneyAmount.meta({ description: 'cost - returnedCost' }),
  margin: moneyAmount.meta({ description: 'netRevenue - costOfSales' }),
};

export const analyticsFiguresSchema = z
  .object(figureFields)
  .meta({ id: 'AnalyticsFigures' });
export type AnalyticsFiguresDto = z.infer<typeof analyticsFiguresSchema>;

const variantRef = {
  variantId: z.uuid().nullable().meta({
    description: 'Null for custom bouquets, which have no variant',
  }),
  sku: z.string().nullable(),
  productName: z.string().nullable(),
};

export const dashboardSchema = z
  .object({
    from: businessDate,
    to: businessDate,
    today: businessDate.meta({
      description: 'Today in the network time zone',
    }),
    timeZone: z.string(),
    currency: z.string().length(3),
    refreshedAt: z.iso.datetime().nullable().meta({
      description:
        'Returns, waste and the top lists are as of this time (the oldest refresh of their views); null before the first refresh. Sales are live',
    }),
    totals: analyticsFiguresSchema,
    days: z
      .array(
        z
          .object({ businessDate, ...figureFields })
          .meta({ id: 'AnalyticsDay' }),
      )
      .meta({ description: 'Every day of the period, oldest first' }),
    locations: z
      .array(
        z
          .object({ locationId: z.uuid(), ...figureFields })
          .meta({ id: 'AnalyticsLocation' }),
      )
      .meta({ description: 'Stores with any figure in the period' }),
    channels: z
      .array(
        z
          .object({ channel: orderChannelSchema, ...salesFields })
          .meta({ id: 'AnalyticsChannelSales' }),
      )
      .meta({ description: 'Both channels, also when empty' }),
    wasteReasons: z
      .array(
        z
          .object({
            reason: wasteReasonSchema,
            qty: z.number().int(),
            cost: moneyAmount,
            averageAgeHours: z.number().meta({
              description:
                'Average hours between receipt of the batch and the waste, one decimal',
            }),
          })
          .meta({ id: 'AnalyticsWasteReason' }),
      )
      .meta({ description: 'Reasons with waste in the period, by cost' }),
    topVariants: z
      .array(
        z
          .object({
            ...variantRef,
            qty: z.number().int(),
            lineTotal: moneyAmount.meta({
              description:
                'Lines after their own discounts, before order-level ones',
            }),
            cost: moneyAmount,
          })
          .meta({ id: 'AnalyticsTopVariant' }),
      )
      .meta({ description: `Up to ${TOP_VARIANTS_LIMIT} by line total` }),
    topWasteVariants: z
      .array(
        z
          .object({ ...variantRef, qty: z.number().int(), cost: moneyAmount })
          .meta({ id: 'AnalyticsTopWasteVariant' }),
      )
      .meta({ description: `Up to ${TOP_VARIANTS_LIMIT} by waste cost` }),
  })
  .meta({ id: 'AnalyticsDashboard' });
export type DashboardDto = z.infer<typeof dashboardSchema>;
