import { z } from 'zod';
import { moneyAmount } from '../openapi/money.contract.js';
import { orderPaymentMethod } from '../orders/orders.schema.js';
import { paymentMethod, paymentState } from './payments.schema.js';

export const paymentMethodsSchema = z
  .object({
    methods: z.array(z.enum(orderPaymentMethod.enumValues)).meta({
      description:
        'Payment methods the storefront may offer: `online` only when a payment provider is configured; `in_store` is only for pickup orders',
    }),
  })
  .meta({ id: 'PaymentMethods' });
export type PaymentMethodsDto = z.infer<typeof paymentMethodsSchema>;

export const guestPaymentSchema = z
  .object({
    id: z.uuid(),
    method: z.enum(paymentMethod.enumValues).meta({
      id: 'PaymentInstrument',
      description:
        'How the payment was made: `online_card`, or at the counter `pos_cash` / `pos_card`',
    }),
    amount: moneyAmount,
    state: z.enum(paymentState.enumValues).meta({
      id: 'PaymentAttemptState',
      description:
        '`pending` until the provider answers, then `completed` or `failed`',
    }),
    redirectUrl: z.string().nullable().meta({
      description:
        'Where the customer completes a redirect payment; null when the provider answered at once',
    }),
    createdAt: z.iso.datetime(),
    settledAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'GuestPayment' });
export type GuestPaymentDto = z.infer<typeof guestPaymentSchema>;

export const staffPaymentSchema = guestPaymentSchema
  .extend({
    provider: z.string().meta({ description: 'Provider that took it' }),
    providerRef: z.string().nullable().meta({
      description: 'The provider id of the payment; null until it answers',
    }),
  })
  .meta({ id: 'StaffPayment' });
export type StaffPaymentDto = z.infer<typeof staffPaymentSchema>;

export const staffPaymentListSchema = z
  .object({ items: z.array(staffPaymentSchema) })
  .meta({ id: 'StaffPaymentList' });
export type StaffPaymentListDto = z.infer<typeof staffPaymentListSchema>;
