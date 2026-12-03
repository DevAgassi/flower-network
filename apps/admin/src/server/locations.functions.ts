import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure } from './failure';

export type Location = ApiSchemas['Location'];

// Validators mirror apps/api/src/locations/locations.contract.ts.
const idSchema = z.uuid();
const nameSchema = z.string().trim().min(1).max(200);
const kindSchema = z.enum(['store', 'warehouse']);
const statusSchema = z.enum(['active', 'archived']);
const addressSchema = z.string().trim().min(1).max(500);
const latitudeSchema = z.number().min(-90).max(90);
const longitudeSchema = z.number().min(-180).max(180);
const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{5,31}$/);
const pickupHoldSchema = z.number().int().min(1).max(168);
const hoursSchema = z
  .array(
    z.object({
      weekday: z.number().int().min(1).max(7),
      opens: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      closes: z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/),
    }),
  )
  .max(7);

export const listLocations = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ includeArchived: z.boolean() }))
  .handler(
    async ({ context, data: { includeArchived } }): Promise<Location[]> => {
      const { data, response } = await context.api.GET('/locations', {
        params: {
          query: { includeArchived: includeArchived ? 'true' : 'false' },
        },
      });
      if (data) return data;
      onUnauthorized(response);
      throw new Error(`API responded ${response.status}`);
    },
  );

/** One location, or null when the API answers 404. */
export const getLocation = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<Location | null> => {
    const { data, response } = await context.api.GET('/locations/{id}', {
      params: { path: { id } },
    });
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

export const createLocation = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      name: nameSchema,
      kind: kindSchema,
      address: addressSchema,
      latitude: latitudeSchema.optional(),
      longitude: longitudeSchema.optional(),
      phone: phoneSchema.optional(),
      pickupHoldHours: pickupHoldSchema.optional(),
      hours: hoursSchema,
    }),
  )
  .handler(
    async ({
      context,
      data: body,
    }): Promise<{ ok: true; location: Location } | Failure> => {
      const { data, response } = await context.api.POST('/locations', { body });
      if (!data) return failure(response, 'nameTaken');
      return { ok: true, location: data };
    },
  );

/** Archive and restore are a change of `status`. `null` clears coordinates or phone. */
export const updateLocation = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      name: nameSchema.optional(),
      kind: kindSchema.optional(),
      status: statusSchema.optional(),
      address: addressSchema.optional(),
      latitude: latitudeSchema.nullable().optional(),
      longitude: longitudeSchema.nullable().optional(),
      phone: phoneSchema.nullable().optional(),
      pickupHoldHours: pickupHoldSchema.optional(),
      hours: hoursSchema.optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { id, ...body },
    }): Promise<{ ok: true; location: Location } | Failure> => {
      const { data, response } = await context.api.PATCH('/locations/{id}', {
        params: { path: { id } },
        body,
      });
      if (!data) return failure(response, 'nameTaken');
      return { ok: true, location: data };
    },
  );

export type DeliveryZones = ApiSchemas['DeliveryZones'];

/** The store's delivery zones, or null when the API answers 404. */
export const getDeliveryZones = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<DeliveryZones | null> => {
    const { data, response } = await context.api.GET(
      '/locations/{id}/delivery-zones',
      { params: { path: { id } } },
    );
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

// Mirrors apps/api/src/fulfillment/fulfillment.contract.ts.
const moneySchema = z.string().regex(/^\d{1,11}$/);

/** Replaces the whole set; the editor only shows it for stores. */
export const replaceDeliveryZones = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      zones: z
        .array(
          z.object({
            radiusM: z.number().int().min(1).max(100_000),
            cost: moneySchema,
            minOrderTotal: moneySchema,
          }),
        )
        .max(20),
    }),
  )
  .handler(
    async ({
      context,
      data: { id, zones },
    }): Promise<{ ok: true; zones: DeliveryZones } | Failure> => {
      const { data, response } = await context.api.PUT(
        '/locations/{id}/delivery-zones',
        { params: { path: { id } }, body: { zones } },
      );
      if (!data) return failure(response);
      return { ok: true, zones: data };
    },
  );

export type DeliverySchedule = ApiSchemas['DeliverySchedule'];
export type DeliverySlots = ApiSchemas['DeliverySlots'];
export type DeliverySlot = ApiSchemas['DeliverySlot'];

/** The store's weekly delivery schedule, or null when the API answers 404. */
export const getDeliverySchedule = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(
    async ({ context, data: { id } }): Promise<DeliverySchedule | null> => {
      const { data, response } = await context.api.GET(
        '/locations/{id}/delivery-schedule',
        { params: { path: { id } } },
      );
      if (data) return data;
      onUnauthorized(response);
      if (response.status === 404) return null;
      throw new Error(`API responded ${response.status}`);
    },
  );

/** The store's slots for the next 14 days, or null when the API answers 404. */
export const getDeliverySlots = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<DeliverySlots | null> => {
    const { data, response } = await context.api.GET(
      '/locations/{id}/delivery-slots',
      { params: { path: { id } } },
    );
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

// Mirrors the schedule request of apps/api/src/fulfillment/fulfillment.contract.ts.
const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** Replaces the whole schedule; the editor only shows it for stores. */
export const replaceDeliverySchedule = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      windows: z.array(
        z.object({
          weekday: z.number().int().min(1).max(7),
          startsAt: timeOfDaySchema,
          endsAt: timeOfDaySchema,
          capacity: z.number().int().min(1).max(1000),
        }),
      ),
    }),
  )
  .handler(
    async ({
      context,
      data: { id, windows },
    }): Promise<{ ok: true; schedule: DeliverySchedule } | Failure> => {
      const { data, response } = await context.api.PUT(
        '/locations/{id}/delivery-schedule',
        { params: { path: { id } }, body: { windows } },
      );
      if (!data) return failure(response);
      return { ok: true, schedule: data };
    },
  );

/** Sets (`null` resets) the capacity of one date's slot. */
export const overrideSlotCapacity = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      startsAt: z.iso.datetime(),
      capacity: z.number().int().min(0).max(1000).nullable(),
    }),
  )
  .handler(
    async ({
      context,
      data: { id, startsAt, capacity },
    }): Promise<{ ok: true; slot: DeliverySlot } | Failure> => {
      const { data, response } = await context.api.PUT(
        '/locations/{id}/delivery-slots/{startsAt}',
        { params: { path: { id, startsAt } }, body: { capacity } },
      );
      if (!data) return failure(response, 'slotPassed');
      return { ok: true, slot: data };
    },
  );
