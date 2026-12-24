import { z } from 'zod';
import { moneyAmount } from '../openapi/money.contract.js';
import { orderPaymentMethod } from '../orders/orders.schema.js';
import { paymentMethod, paymentState } from './payments.schema.js';

export const paymentMethodsSchema = z
  .object({
    methods: z.array(z.enum(orderPaymentMethod.enumValues)).meta({
      description:
        'Payment methods the storefront may offer: `online` only when a payment provider accepts the network currency; `in_store` is only for pickup orders',
    }),
    providers: z.array(z.string()).meta({
      description:
        'Names of the enabled providers that accept the network currency, the default first (`liqpay`, `monobank`, `wayforpay`, `fake`); empty when online payment is off. Pass one as `provider` to start a payment',
    }),
  })
  .meta({ id: 'PaymentMethods' });
export type PaymentMethodsDto = z.infer<typeof paymentMethodsSchema>;

export const startPaymentSchema = z
  .object({
    provider: z.string().max(50).optional().meta({
      description:
        'Provider to pay with, one of `GET /payments/methods` `providers`; default the first. Ignored when an attempt is already open',
    }),
    locale: z.string().max(35).optional().meta({
      description:
        'BCP 47 locale of the storefront page (one of LOCALES), for the provider checkout and the return URL; default DEFAULT_LOCALE',
    }),
  })
  .meta({ id: 'StartPayment' });
export type StartPaymentDto = z.infer<typeof startPaymentSchema>;

export const webhookProviderSchema = z
  .string()
  .regex(/^[a-z0-9_-]{1,50}$/)
  .meta({ description: 'Provider name, as in `GET /payments/methods`' });

export const webhookAckSchema = z.record(z.string(), z.unknown()).meta({
  id: 'WebhookAck',
  description:
    '`{ received: true }`, or the answer the provider expects (WayForPay: `orderReference`, `status`, `time`, `signature`)',
});
export type WebhookAckDto = z.infer<typeof webhookAckSchema>;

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
    cashRounding: moneyAmount.meta({
      description:
        'Signed cash rounding of a counter cash payment, minor units: the drawer got amount + cashRounding. 0 for every other payment',
    }),
  })
  .meta({ id: 'StaffPayment' });
export type StaffPaymentDto = z.infer<typeof staffPaymentSchema>;

export const staffPaymentListSchema = z
  .object({ items: z.array(staffPaymentSchema) })
  .meta({ id: 'StaffPaymentList' });
export type StaffPaymentListDto = z.infer<typeof staffPaymentListSchema>;
