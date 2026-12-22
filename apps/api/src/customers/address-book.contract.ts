import { z } from 'zod';
import {
  latitudeSchema,
  longitudeSchema,
} from '../fulfillment/fulfillment.contract.js';
import { phoneSchema } from '../openapi/contact.contract.js';

/** Most addresses, and most recipients, one customer may keep. */
export const MAX_SAVED_ENTRIES = 20;

export const savedEntryIdSchema = z.uuid();

export const saveAddressSchema = z
  .object({
    label: z.string().trim().min(1).max(100).nullable().optional().meta({
      description:
        "The customer's own name for the address; omitted or `null` = none",
      example: 'Home',
    }),
    address: z.string().trim().min(1).max(500).meta({
      description: 'Delivery address as the customer writes it',
    }),
    latitude: latitudeSchema.meta({
      description: 'Delivery point, WGS 84 degrees',
    }),
    longitude: longitudeSchema.meta({
      description: 'Delivery point, WGS 84 degrees',
    }),
  })
  .meta({
    id: 'SaveCustomerAddressRequest',
    description: 'The whole entry: an update replaces every field',
  });
export type SaveAddressBody = z.infer<typeof saveAddressSchema>;

export const savedAddressSchema = z
  .object({
    id: z.uuid(),
    label: z.string().nullable(),
    address: z.string(),
    latitude: z.number(),
    longitude: z.number(),
  })
  .meta({
    id: 'CustomerAddress',
    description: 'A delivery address saved in the customer account',
  });
export type SavedAddressDto = z.infer<typeof savedAddressSchema>;

export const savedAddressListSchema = z
  .object({
    items: z.array(savedAddressSchema).meta({
      description: `Newest first; at most ${MAX_SAVED_ENTRIES}`,
    }),
  })
  .meta({ id: 'CustomerAddressList' });
export type SavedAddressListDto = z.infer<typeof savedAddressListSchema>;

export const saveRecipientSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    phone: phoneSchema,
  })
  .meta({
    id: 'SaveCustomerRecipientRequest',
    description: 'The whole entry: an update replaces every field',
  });
export type SaveRecipientBody = z.infer<typeof saveRecipientSchema>;

export const savedRecipientSchema = z
  .object({ id: z.uuid(), name: z.string(), phone: z.string() })
  .meta({
    id: 'CustomerRecipient',
    description: 'A recipient saved in the customer account',
  });
export type SavedRecipientDto = z.infer<typeof savedRecipientSchema>;

export const savedRecipientListSchema = z
  .object({
    items: z.array(savedRecipientSchema).meta({
      description: `Newest first; at most ${MAX_SAVED_ENTRIES}`,
    }),
  })
  .meta({ id: 'CustomerRecipientList' });
export type SavedRecipientListDto = z.infer<typeof savedRecipientListSchema>;
