import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { contentLocale } from '#/i18n/units.server';
import { apiFailure } from '#/lib/api.server';
import { visitorApi } from '#/lib/visitor-api.server';
import { byMonth, type HolidayMonth } from './holiday-months';

export type Holiday = ApiSchemas['StorefrontHoliday'];

/** Holidays of the next twelve months under their months (CNT-05). */
export const getHolidays = createServerFn({ method: 'GET' })
  .validator(z.object({ locale: z.string().max(35) }))
  .handler(async ({ data: { locale } }): Promise<HolidayMonth<Holiday>[]> => {
    const { data, response } = await visitorApi().GET('/storefront/holidays', {
      params: { query: { locale } },
    });
    if (!data) throw apiFailure('/storefront/holidays', response.status);
    return byMonth(data.items, contentLocale(locale));
  });
