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

export const storefrontDeliveryZonesSchema = z
  .object({
    items: z.array(
      z
        .object({
          id: z.uuid(),
          name: z.string().meta({ description: 'Name of the store' }),
          zones: z
            .array(deliveryZoneSchema.omit({ id: true }))
            .meta({ description: 'Smallest radius first, at least one' }),
        })
        .meta({ id: 'StorefrontStoreDelivery' }),
    ),
  })
  .meta({ id: 'StorefrontDeliveryZones' });
export type StorefrontDeliveryZonesDto = z.infer<
  typeof storefrontDeliveryZonesSchema
>;

const MAX_WINDOWS_PER_WEEKDAY = 12;

const timeOfDaySchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM, 24-hour')
  .meta({ description: 'Wall-clock time HH:MM in the network time zone' });

const scheduleWindowInputSchema = z
  .object({
    weekday: z.number().int().min(1).max(7).meta({
      description: 'ISO weekday: 1 = Monday … 7 = Sunday',
    }),
    startsAt: timeOfDaySchema,
    endsAt: timeOfDaySchema,
    capacity: z.number().int().min(1).max(1000).meta({
      description: 'Courier orders the window takes on one date',
    }),
  })
  .refine((w) => w.startsAt < w.endsAt, 'A window must start before it ends');

/** True when two windows of one weekday overlap or exceed the per-day limit. */
function hasWindowProblem(
  windows: readonly z.infer<typeof scheduleWindowInputSchema>[],
): string | null {
  for (let weekday = 1; weekday <= 7; weekday++) {
    const day = windows
      .filter((w) => w.weekday === weekday)
      .sort((a, b) => (a.startsAt < b.startsAt ? -1 : 1));
    if (day.length > MAX_WINDOWS_PER_WEEKDAY) {
      return `At most ${MAX_WINDOWS_PER_WEEKDAY} windows per weekday`;
    }
    for (let i = 1; i < day.length; i++) {
      if (day[i]!.startsAt < day[i - 1]!.endsAt) {
        return 'Windows of one weekday must not overlap';
      }
    }
  }
  return null;
}

export const replaceDeliveryScheduleRequestSchema = z
  .object({ windows: z.array(scheduleWindowInputSchema) })
  .superRefine((value, ctx) => {
    const problem = hasWindowProblem(value.windows);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  })
  .meta({ id: 'ReplaceDeliveryScheduleRequest' });
export type ReplaceDeliveryScheduleRequest = z.infer<
  typeof replaceDeliveryScheduleRequestSchema
>;

export const deliveryScheduleWindowSchema = z
  .object({
    id: z.uuid(),
    weekday: z.number().int(),
    startsAt: timeOfDaySchema,
    endsAt: timeOfDaySchema,
    capacity: z.number().int(),
  })
  .meta({ id: 'DeliveryScheduleWindow' });

export const deliveryScheduleSchema = z
  .object({
    locationId: z.uuid(),
    windows: z.array(deliveryScheduleWindowSchema).meta({
      description: 'By weekday, then start time',
    }),
  })
  .meta({ id: 'DeliverySchedule' });
export type DeliveryScheduleDto = z.infer<typeof deliveryScheduleSchema>;

export const deliverySlotSchema = z
  .object({
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    capacity: z.number().int().meta({
      description: "Effective capacity: the override, else the schedule's",
    }),
    booked: z.number().int(),
    overridden: z.boolean().meta({
      description: 'True when staff set the capacity for this date',
    }),
    available: z.boolean().meta({ description: 'booked < capacity' }),
  })
  .meta({ id: 'DeliverySlot' });
export type DeliverySlotDto = z.infer<typeof deliverySlotSchema>;

export const deliverySlotsSchema = z
  .object({
    locationId: z.uuid(),
    slots: z.array(deliverySlotSchema).meta({
      description:
        'The next 14 days in time order; slots less than 60 minutes ahead are left out',
    }),
  })
  .meta({ id: 'DeliverySlots' });
export type DeliverySlotsDto = z.infer<typeof deliverySlotsSchema>;

export const overrideSlotCapacityRequestSchema = z
  .object({
    capacity: z.number().int().min(0).max(1000).nullable().meta({
      description:
        "Capacity for this date: 0 closes the slot, null takes the schedule's again",
    }),
  })
  .meta({ id: 'OverrideSlotCapacityRequest' });
export type OverrideSlotCapacityRequest = z.infer<
  typeof overrideSlotCapacityRequestSchema
>;

export const slotStartParamSchema = z.iso.datetime({ offset: true }).meta({
  description: 'Start instant of a schedule window, ISO 8601 (URL-encode `+`)',
});

export const cartDeliverySlotsSchema = z
  .object({
    slots: z.array(
      z
        .object({
          startsAt: z.iso.datetime(),
          endsAt: z.iso.datetime(),
          available: z.boolean().meta({
            description: 'False when the slot is full or closed',
          }),
        })
        .meta({ id: 'CartDeliverySlot' }),
    ),
  })
  .meta({
    id: 'CartDeliverySlots',
    description:
      "Delivery slots of the cart's store; empty when the store has no schedule",
  });
export type CartDeliverySlotsDto = z.infer<typeof cartDeliverySlotsSchema>;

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
