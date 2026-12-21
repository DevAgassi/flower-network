import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';

export type AnalyticsDashboard = ApiSchemas['AnalyticsDashboard'];
export type AnalyticsFigures = ApiSchemas['AnalyticsFigures'];
export type WasteReason = ApiSchemas['WasteReason'];

/** The dashboard, or the API's message for a period it rejects (400). */
export type DashboardResult =
  { ok: true; dashboard: AnalyticsDashboard } | { ok: false; message: string };

// Validators mirror apps/api/src/analytics/analytics.contract.ts.
export const getAnalyticsDashboard = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      locationId: z.uuid().optional(),
    }),
  )
  .handler(async ({ context, data: query }): Promise<DashboardResult> => {
    const { data, error, response } = await context.api.GET(
      '/analytics/dashboard',
      { params: { query } },
    );
    if (data) return { ok: true, dashboard: data };
    onUnauthorized(response);
    if (response.status === 400) {
      const message = error?.message;
      return {
        ok: false,
        message: Array.isArray(message)
          ? message.join('; ')
          : (message ?? 'Bad request'),
      };
    }
    throw new Error(`API responded ${response.status}`);
  });
