import { z } from 'zod';

/** Services the page knows; one without an address is left out. */
export const MONITORED_SERVICES = [
  'database',
  'redis',
  'outbox',
  'storage',
  'prometheus',
  'grafana',
  'jaeger',
  'mailpit',
  'pgadmin',
] as const;

export const METRICS_RANGES = ['1h', '6h', '24h', '7d'] as const;
export type MetricsRange = (typeof METRICS_RANGES)[number];

/** Whether the source of a part of the page answered. */
const sourceStatus = z.enum(['ok', 'unavailable', 'not_configured']).meta({
  description:
    '`not_configured`: the service has no address; `unavailable`: it did not answer in time or answered with an error',
});

export const monitoringServicesSchema = z
  .object({
    checkedAt: z.iso.datetime(),
    services: z.array(
      z
        .object({
          id: z.enum(MONITORED_SERVICES),
          status: z.enum(['up', 'down']),
          responseMs: z
            .number()
            .int()
            .nullable()
            .meta({ description: 'Null when the service is down' }),
          url: z.string().nullable().meta({
            description:
              'Its web page. Null when it has none, and always in production, where the services open only through an SSH tunnel',
          }),
          login: z
            .object({ user: z.string(), password: z.string() })
            .nullable()
            .meta({
              description:
                'Sign-in of the web page of a service that runs on this computer. Null when it asks for none, and always in production',
            }),
        })
        .meta({ id: 'MonitoredService' }),
    ),
  })
  .meta({ id: 'MonitoringServices' });

export const metricsQuerySchema = z.object({
  range: z
    .enum(METRICS_RANGES)
    .default('1h')
    .meta({ description: 'Period ending now (default 1h)' }),
});

export const monitoringMetricsSchema = z
  .object({
    status: sourceStatus,
    times: z
      .array(z.iso.datetime())
      .meta({ description: 'Moments of the values of every series' }),
    charts: z.array(
      z
        .object({
          id: z.enum([
            'requests',
            'errors',
            'latency',
            'outbox',
            'memory',
            'event_loop',
          ]),
          unit: z.enum(['per_second', 'ratio', 'seconds', 'count', 'bytes']),
          series: z.array(
            z.object({
              id: z.enum([
                'total',
                'p50',
                'p95',
                'pending',
                'dead_letters',
                'api',
                'worker',
              ]),
              values: z.array(z.number().nullable()).meta({
                description:
                  'One per moment of `times`; null = no data, not zero',
              }),
            }),
          ),
        })
        .meta({ id: 'MonitoringChart' }),
    ),
    targets: z
      .array(
        z.object({
          job: z.string(),
          status: z.enum(['up', 'down', 'unknown']),
          lastScrapeAt: z.iso.datetime().nullable(),
          since: z.iso.datetime().nullable().meta({
            description:
              'Start of the current status, to a minute; null = unknown',
          }),
          sinceExact: z.boolean().meta({
            description:
              'False: no other status in the last 7 days, so `since` is only the oldest measurement',
          }),
        }),
      )
      .meta({ description: 'Processes whose metrics Prometheus collects' }),
    alerts: z
      .array(
        z.object({
          name: z.string(),
          state: z.enum(['inactive', 'pending', 'firing']),
          severity: z.string().nullable(),
          summary: z.string().nullable(),
          activeAt: z.iso.datetime().nullable(),
        }),
      )
      .meta({
        description:
          'Every loaded alert rule, firing ones first; empty = no rule is loaded',
      }),
  })
  .meta({ id: 'MonitoringMetrics' });

export const monitoringMailSchema = z
  .object({
    status: sourceStatus,
    total: z.number().int().meta({ description: 'Messages Mailpit holds' }),
    messages: z
      .array(
        z.object({
          id: z.string(),
          subject: z.string(),
          to: z.array(z.string()),
          createdAt: z.iso.datetime({ offset: true }),
          url: z
            .string()
            .nullable()
            .meta({ description: 'The message in Mailpit' }),
        }),
      )
      .meta({
        description:
          'The latest ones. Without the text: it holds sign-in links',
      }),
  })
  .meta({ id: 'MonitoringMail' });

export type MonitoringServicesDto = z.infer<typeof monitoringServicesSchema>;
export type MonitoredServiceDto = MonitoringServicesDto['services'][number];
export type MetricsQuery = z.output<typeof metricsQuerySchema>;
export type MonitoringMetricsDto = z.infer<typeof monitoringMetricsSchema>;
export type MonitoringMailDto = z.infer<typeof monitoringMailSchema>;
