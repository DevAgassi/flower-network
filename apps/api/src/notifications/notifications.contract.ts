import { z } from 'zod';

export const sendTestEmailSchema = z
  .object({
    email: z.email().max(254).optional().meta({
      description:
        'Address to send to; default the email of the signed-in user',
    }),
  })
  .meta({ id: 'SendTestEmail' });
export type SendTestEmailDto = z.infer<typeof sendTestEmailSchema>;

export const testEmailResultSchema = z
  .object({
    queued: z.boolean().meta({
      description:
        '`true`: the mail is queued and goes out within seconds; `false`: notifications are off (`NOTIFICATION_CHANNELS` is empty), nothing was recorded',
    }),
  })
  .meta({ id: 'TestEmailResult' });
export type TestEmailResultDto = z.infer<typeof testEmailResultSchema>;
