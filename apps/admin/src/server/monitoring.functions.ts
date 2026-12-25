import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { METRICS_RANGES } from '#/monitoring/metrics';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';

export type MonitoringServices = ApiSchemas['MonitoringServices'];
export type MonitoringMetrics = ApiSchemas['MonitoringMetrics'];
export type MonitoringMail = ApiSchemas['MonitoringMail'];

export const getMonitoringServices = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<MonitoringServices> => {
    const { data, response } = await context.api.GET('/monitoring/services');
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

export const getMonitoringMetrics = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ range: z.enum(METRICS_RANGES) }))
  .handler(async ({ context, data: query }): Promise<MonitoringMetrics> => {
    const { data, response } = await context.api.GET('/monitoring/metrics', {
      params: { query },
    });
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

export const getMonitoringMail = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<MonitoringMail> => {
    const { data, response } = await context.api.GET('/monitoring/mail');
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });
