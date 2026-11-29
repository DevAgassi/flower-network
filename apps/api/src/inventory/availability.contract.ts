import { z } from 'zod';

export const MAX_AVAILABILITY_VARIANTS = 50;

export const availabilityQuerySchema = z.object({
  variantIds: z
    .string()
    // Ids are stored lowercase; compare and dedupe them that way.
    .transform((s) => [
      ...new Set(s.split(',').map((id) => id.trim().toLowerCase())),
    ])
    .pipe(z.array(z.uuid()).min(1).max(MAX_AVAILABILITY_VARIANTS)),
  locationId: z.uuid().optional(),
});
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;

export const availabilityLocationSchema = z
  .object({
    locationId: z.uuid(),
    availableQty: z
      .number()
      .int()
      .min(1)
      .meta({ description: 'Pieces the store can sell now' }),
  })
  .meta({ id: 'AvailabilityLocation' });

export const availabilityItemSchema = z
  .object({
    variantId: z.uuid(),
    locations: z.array(availabilityLocationSchema).meta({
      description: 'Active stores with a positive quantity, ordered by id',
    }),
  })
  .meta({ id: 'AvailabilityItem' });

export const availabilitySchema = z
  .object({ items: z.array(availabilityItemSchema) })
  .meta({
    id: 'Availability',
    description:
      'Storefront-visible variants among the requested ones, in request order',
  });
export type AvailabilityDto = z.infer<typeof availabilitySchema>;
