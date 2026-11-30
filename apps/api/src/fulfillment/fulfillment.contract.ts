import { z } from 'zod';
import { moneyAmount, moneyInput } from '../openapi/money.contract.js';
import { shipmentMethod } from './fulfillment.schema.js';
import {
  MAX_DELIVERY_ZONES,
  MAX_ZONE_RADIUS_M,
  type ShippingOption,
} from './shipping-options.js';

export const shipmentMethodSchema = z.enum(shipmentMethod.enumValues).meta({
  id: 'ShipmentMethod',
  description: 'pickup: the customer collects at the store; courier: delivery',
});

export const latitudeSchema = z.number().min(-90).max(90);
export const longitudeSchema = z.number().min(-180).max(180);

const deliveryZoneInputSchema = z.object({
  radiusM: z.number().int().min(1).max(MAX_ZONE_RADIUS_M).meta({
    description:
      'Outer radius of the zone, straight-line meters from the store',
  }),
  cost: moneyInput.meta({ description: 'Delivery cost in minor units' }),
  minOrderTotal: moneyInput.optional().meta({
    description:
      'Goods total (lines after discounts) needed for delivery to this zone; default 0',
  }),
});

export const replaceDeliveryZonesRequestSchema = z
  .object({
    zones: z
      .array(deliveryZoneInputSchema)
      .max(MAX_DELIVERY_ZONES)
      .refine(
        (zones) => new Set(zones.map((z) => z.radiusM)).size === zones.length,
        'Zone radii must be unique',
      ),
  })
  .meta({ id: 'ReplaceDeliveryZonesRequest' });
export type ReplaceDeliveryZonesRequest = z.infer<
  typeof replaceDeliveryZonesRequestSchema
>;

export const deliveryZoneSchema = z
  .object({
    id: z.uuid(),
    radiusM: z.number().int(),
    cost: moneyAmount,
    minOrderTotal: moneyAmount,
  })
  .meta({ id: 'DeliveryZone' });

export const deliveryZonesSchema = z
  .object({
    locationId: z.uuid(),
    zones: z
      .array(deliveryZoneSchema)
      .meta({ description: 'Smallest radius first' }),
  })
  .meta({ id: 'DeliveryZones' });
export type DeliveryZonesDto = z.infer<typeof deliveryZonesSchema>;

export const courierUnavailableReasonSchema = z
  .enum(['no_delivery', 'address_required', 'out_of_zone', 'below_minimum'])
  .meta({
    id: 'CourierUnavailableReason',
    description:
      'no_delivery: the store has no delivery zones; address_required: no point given; out_of_zone: farther than the largest zone; below_minimum: goods total under the zone minimum',
  });

export const shippingOptionSchema = z
  .object({
    method: shipmentMethodSchema,
    available: z.boolean(),
    cost: moneyAmount
      .nullable()
      .meta({ description: 'Delivery cost; null when not available' }),
    reason: courierUnavailableReasonSchema.nullable().meta({
      description: 'Why the method is not available; null when it is',
    }),
    distanceM: z.number().int().nullable().meta({
      description:
        'Straight-line meters from the store to the point (courier, when known)',
    }),
    minOrderTotal: moneyAmount.nullable().meta({
      description: 'Minimum goods total of the matched zone (courier)',
    }),
  })
  .meta({ id: 'ShippingOption' });
export type ShippingOptionDto = z.infer<typeof shippingOptionSchema>;

export function toShippingOptionDto(option: ShippingOption): ShippingOptionDto {
  if (option.available) {
    const courier = option.method === 'courier';
    return {
      method: option.method,
      available: true,
      cost: option.cost.toString(),
      reason: null,
      distanceM: courier ? option.distanceM : null,
      minOrderTotal: courier ? option.minOrderTotal.toString() : null,
    };
  }
  return {
    method: option.method,
    available: false,
    cost: null,
    reason: option.reason,
    distanceM: option.distanceM,
    minOrderTotal: option.minOrderTotal?.toString() ?? null,
  };
}
