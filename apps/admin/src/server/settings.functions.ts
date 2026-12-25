import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure } from './failure';
import { dropSettingsCache } from './network-settings';

export type NetworkSettings = ApiSchemas['Settings'];

/** The settings fresh from the API (the owner's screen must show the real lock state). */
export const getSettings = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<NetworkSettings> => {
    const { data, response } = await context.api.GET('/settings');
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

// The API repeats and extends these checks (known currency, country, zone, locale).
const updateSchema = z
  .object({
    currency: z.string().regex(/^[A-Z]{3}$/),
    country: z.string().regex(/^[A-Z]{2}$/),
    timeZone: z.string().min(1).max(100),
    defaultLocale: z.string().min(1).max(35).nullable(),
    cashRoundingStep: z.number().int().min(2).nullable(),
    posDiscountLimitPercent: z.number().int().min(0).max(100),
  })
  .partial();

export const updateSettings = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(updateSchema)
  .handler(
    async ({
      context,
      data,
    }): Promise<{ ok: true; settings: NetworkSettings } | Failure> => {
      const { data: settings, response } = await context.api.PATCH(
        '/settings',
        { body: data },
      );
      if (settings) {
        // This instance shows the change at once; the others within 60 s.
        dropSettingsCache();
        return { ok: true, settings };
      }
      // The only 409 of this call is `currency_locked`.
      return failure(response, 'currencyLocked');
    },
  );

/**
 * Queues a test message: to `phone`, or without it to the email of the
 * signed-in owner (the API's default recipient). The check of the mail and SMS
 * settings after a deploy. `queued: false` means that the server has no
 * channel for it.
 */
export const sendTestMessage = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ phone: z.string().trim().min(1).max(32).optional() }))
  .handler(
    async ({
      context,
      data: body,
    }): Promise<{ ok: true; queued: boolean } | Failure> => {
      const { data, response } = await context.api.POST('/notifications/test', {
        body,
      });
      if (data) return { ok: true, queued: data.queued };
      return failure(response);
    },
  );
