import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { z } from 'zod';
import { Mail } from '#/components/monitoring/mail';
import { Metrics } from '#/components/monitoring/metrics';
import { MONITORING_KEY } from '#/components/monitoring/section';
import { Services } from '#/components/monitoring/services';
import { RouteNotFound } from '#/components/route-not-found';
import { Button } from '#/components/ui/button';
import { requirePermission } from '#/lib/require-permission';
import { METRICS_RANGES } from '#/monitoring/metrics';

const searchSchema = z.object({
  range: z.enum(METRICS_RANGES).optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/monitoring')({
  beforeLoad: ({ context }) => requirePermission(context, 'monitoring:read'),
  validateSearch: searchSchema,
  notFoundComponent: RouteNotFound,
  component: MonitoringPage,
});

/** Each part asks for its own data, so a slow or broken one holds up no other. */
function MonitoringPage() {
  const { range = '1h' } = Route.useSearch();
  const t = useTranslations('monitoring');
  const queryClient = useQueryClient();
  const fetching = useIsFetching({ queryKey: [MONITORING_KEY] }) > 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t('title')}</h1>
          <p className="text-muted-foreground">{t('description')}</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={fetching}
          onClick={() =>
            void queryClient.invalidateQueries({ queryKey: [MONITORING_KEY] })
          }
        >
          {t('refresh')}
        </Button>
      </div>
      <Services />
      <Metrics range={range} />
      <Mail />
    </div>
  );
}
