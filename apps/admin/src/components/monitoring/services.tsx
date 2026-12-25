import { useQuery } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { ExternalLink } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card';
import { getMonitoringServices } from '#/server/monitoring.functions';
import { MONITORING_KEY, Section, Unavailable } from './section';

/** Every configured service: whether it answers, and the way to open it. */
export function Services() {
  const t = useTranslations('monitoring');
  const format = useFormatter();
  const load = useServerFn(getMonitoringServices);
  const { data, isError } = useQuery({
    queryKey: [MONITORING_KEY, 'services'],
    queryFn: () => load(),
    staleTime: 0,
    refetchInterval: 15_000,
  });

  return (
    <Section title={t('services.title')}>
      {/* Old figures must not look current when the API stops answering. */}
      {isError ? (
        <Unavailable>{t('apiUnavailable')}</Unavailable>
      ) : !data ? (
        <p className="text-muted-foreground">{t('loading')}</p>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">
            {t('services.checkedAt', {
              time: format.dateTime(new Date(data.checkedAt), {
                timeStyle: 'medium',
              }),
            })}
          </p>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.services.map(({ id, status, responseMs, url }) => (
              <li key={id} data-service={id} data-status={status}>
                <Card className="h-full">
                  <CardHeader>
                    <CardTitle className="flex items-center justify-between gap-2 text-base">
                      {t(`services.names.${id}`)}
                      <Badge
                        variant={status === 'up' ? 'secondary' : 'destructive'}
                      >
                        {t(`services.status.${status}`)}
                      </Badge>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col gap-2 text-sm">
                    <p>{t(`services.about.${id}`)}</p>
                    <div className="mt-auto flex min-h-8 items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        {responseMs === null
                          ? t('services.noAnswer')
                          : t('services.responseTime', { ms: responseMs })}
                      </span>
                      {url && (
                        <Button asChild variant="outline" size="sm">
                          <a href={url} target="_blank" rel="noreferrer">
                            {t('open')}
                            <span className="sr-only">
                              {t(`services.names.${id}`)}
                            </span>
                            <ExternalLink aria-hidden />
                          </a>
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
          {data.services.every(({ url }) => url === null) && (
            <p className="text-muted-foreground text-sm">
              {t('services.noLinks')}
            </p>
          )}
        </>
      )}
    </Section>
  );
}
