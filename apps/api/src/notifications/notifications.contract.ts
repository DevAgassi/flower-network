import { z } from 'zod';
import { phoneSchema } from '../openapi/contact.contract.js';

export const sendTestNotificationSchema = z
  .object({
    email: z.email().max(254).optional().meta({
      description:
        'Address to send to; default (without `phone`) the email of the signed-in user',
    }),
    phone: phoneSchema.optional().meta({
      description:
        'Mobile number to send to instead, over the first enabled phone channel (`sms`, `viber`)',
      example: '+380 67 123 45 67',
    }),
  })
  .refine((body) => body.email === undefined || body.phone === undefined, {
    message: 'Give an email or a phone, not both',
  })
  .meta({ id: 'SendTestNotification' });
export type SendTestNotificationDto = z.infer<
  typeof sendTestNotificationSchema
>;

export const testNotificationResultSchema = z
  .object({
    queued: z.boolean().meta({
      description:
        '`true`: the message is queued and goes out within seconds; `false`: no enabled channel (`NOTIFICATION_CHANNELS`) delivers to such an address, nothing was recorded',
    }),
  })
  .meta({ id: 'TestNotificationResult' });
export type TestNotificationResultDto = z.infer<
  typeof testNotificationResultSchema
>;
