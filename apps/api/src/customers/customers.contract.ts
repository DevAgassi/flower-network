import { z } from 'zod';
import { CAPTCHA_PROVIDER_NAMES } from '../config/env.schema.js';
import { emailSchema, phoneSchema } from '../openapi/contact.contract.js';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';

/** Header that carries the customer token; never `Authorization` (staff). */
export const CUSTOMER_TOKEN_HEADER = 'x-customer-token';

/** 32 random bytes, base64url without padding. */
export const customerTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

const localeField = z.string().min(2).max(35).meta({
  description:
    'One of the configured locales (LOCALES), compared case-insensitively',
});

/** Same-site relative path: one leading `/`, no backslash, no control chars. */
export const returnToSchema = z
  .string()
  .max(2000)
  // eslint-disable-next-line no-control-regex
  .regex(/^\/(?!\/)[^\\\u0000-\u001f\u007f]*$/, 'A same-site relative path')
  .meta({
    description:
      'Where to return after sign-in: a same-site relative path starting with one `/`',
    example: '/uk/checkout',
  });

export const requestLinkSchema = z
  .object({
    email: emailSchema,
    locale: localeField.optional().meta({
      description:
        'Language of the email; one of the configured locales. Defaults to the network language',
    }),
    returnTo: returnToSchema.optional(),
    captchaToken: z
      .string()
      .regex(/^[\x21-\x7e]{1,2048}$/)
      .optional()
      .meta({
        description:
          'One-time token of the captcha widget; required while `GET /customer-auth/captcha` names a provider',
      }),
  })
  .meta({ id: 'CustomerLinkRequest' });
export type RequestLinkBody = z.infer<typeof requestLinkSchema>;

export const captchaWidgetSchema = z
  .object({
    provider: z.enum(CAPTCHA_PROVIDER_NAMES).meta({
      description: '`none`: the form needs no captcha',
    }),
    siteKey: z.string().nullable().meta({
      description: 'Public key of the widget; null with `none`',
    }),
  })
  .meta({ id: 'CaptchaWidget' });
export type CaptchaWidgetDto = z.infer<typeof captchaWidgetSchema>;

export const verifyLinkSchema = z
  .object({
    token: customerTokenSchema.meta({
      description: 'The token from the fragment of the emailed link',
    }),
  })
  .meta({ id: 'CustomerVerifyRequest' });
export type VerifyLinkBody = z.infer<typeof verifyLinkSchema>;

export const customerSchema = z
  .object({
    id: z.uuid(),
    email: z.string(),
    name: z.string().nullable(),
    phone: z.string().nullable(),
    locale: z.string().nullable().meta({
      description: 'The chosen language; null when not chosen',
    }),
  })
  .meta({ id: 'Customer', description: 'The signed-in customer' });
export type CustomerDto = z.infer<typeof customerSchema>;

export const customerSessionSchema = z
  .object({
    token: customerTokenSchema.meta({
      description: 'Send it in the `X-Customer-Token` header',
    }),
    expiresAt: z.iso.datetime().meta({
      description:
        'When the session ends if unused (30 days idle, 90 days at most)',
    }),
    customer: customerSchema,
    returnTo: returnToSchema.optional().meta({
      description: 'The `returnTo` given when the link was requested, if any',
    }),
  })
  .meta({ id: 'CustomerSession' });
export type CustomerSessionDto = z.infer<typeof customerSessionSchema>;

export const updateCustomerSchema = z
  .object({
    name: z.string().trim().min(1).max(200).nullable().optional(),
    phone: phoneSchema.nullable().optional(),
    locale: localeField.nullable().optional(),
  })
  .meta({
    id: 'UpdateCustomerRequest',
    description: 'Omitted fields stay as they are; `null` clears a field',
  });
export type UpdateCustomerBody = z.infer<typeof updateCustomerSchema>;

export const listCustomersQuerySchema = z.object({
  ...paginationQuery,
  q: z.string().trim().min(1).max(100).optional().meta({
    description:
      'Part of the email or the name (case-insensitive); a term written like a phone (digits, spaces, signs) with 3 or more digits also matches the phone, ignoring spaces and signs',
  }),
});
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;

export const customerRecordSchema = z
  .object({
    id: z.uuid(),
    email: z.string(),
    name: z.string().nullable(),
    phone: z.string().nullable(),
    locale: z.string().nullable().meta({
      description: 'The chosen language; null when not chosen',
    }),
    createdAt: z.iso.datetime(),
    lastLoginAt: z.iso.datetime().nullable().meta({
      description: 'Null before the first sign-in',
    }),
  })
  .meta({
    id: 'CustomerRecord',
    description: 'A customer account as staff see it',
  });
export type CustomerRecordDto = z.infer<typeof customerRecordSchema>;

export const customerRecordPageSchema = pageSchema(
  customerRecordSchema,
  'CustomerRecordPage',
);
export type CustomerRecordPageDto = z.infer<typeof customerRecordPageSchema>;

export const customerIdSchema = z.uuid();
