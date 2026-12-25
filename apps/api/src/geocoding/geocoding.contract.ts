import { z } from 'zod';
import {
  latitudeSchema,
  longitudeSchema,
} from '../fulfillment/fulfillment.contract.js';

const pointSchema = z.object({
  latitude: latitudeSchema,
  longitude: longitudeSchema,
});

export const searchAddressSchema = z
  .object({
    text: z.string().trim().min(3).max(200).meta({
      description: 'What the customer has typed so far',
      example: 'Хрещатик 22',
    }),
    near: pointSchema.optional().meta({
      description: 'Addresses close to this point come first',
    }),
  })
  .meta({ id: 'SearchAddressInput' });
export type SearchAddressBody = z.infer<typeof searchAddressSchema>;

export const reverseAddressSchema = pointSchema.meta({
  id: 'ReverseAddressInput',
});
export type ReverseAddressBody = z.infer<typeof reverseAddressSchema>;

const foundAddressSchema = z
  .object({
    address: z.string().meta({ example: 'Київ, вулиця Хрещатик, 22' }),
    precision: z.enum(['house', 'street']).meta({
      description:
        '`street`: the point is only somewhere on the street, the house is not known',
    }),
    latitude: z.number(),
    longitude: z.number(),
  })
  .meta({ id: 'FoundAddress' });

const available = z.boolean().meta({
  description:
    'False when the search is off or its service does not answer: the address is entered by hand',
});

export const addressSuggestionsSchema = z
  .object({
    available,
    addresses: z
      .array(foundAddressSchema)
      .meta({ description: 'Best match first, at most 5' }),
  })
  .meta({ id: 'AddressSuggestions' });
export type AddressSuggestionsDto = z.infer<typeof addressSuggestionsSchema>;

export const addressAtPointSchema = z
  .object({
    available,
    address: foundAddressSchema.nullable().meta({
      description: 'Null when there is no address within 100 m',
    }),
  })
  .meta({ id: 'AddressAtPoint' });
export type AddressAtPointDto = z.infer<typeof addressAtPointSchema>;
