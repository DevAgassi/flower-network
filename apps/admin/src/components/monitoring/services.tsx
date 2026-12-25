import { useQuery } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { ExternalLink } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import { cn } from '#/lib/utils';
import { ServiceLogin } from './service-login';
import { getMonitoringServices } from '#/server/monitoring.functions';
import { MONITORING_KEY, Section, Unavailable } from './section';

/** Every configured service on one line: whether it answers, and its link. */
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
    <Section
      title={t('services.title')}
      actions={
        data &&
        !isError && (
          <p className="text-muted-foreground text-sm">
            {t('services.checkedAt', {
              time: format.dateTime(new Date(data.checkedAt), {
                timeStyle: 'medium',
              }),
            })}
          </p>
        )
      }
    >
      {/* Old figures must not look current when the API stops answering. */}
      {isError ? (
        <Unavailable>{t('apiUnavailable')}</Unavailable>
      ) : !data ? (
        <p className="text-muted-foreground">{t('loading')}</p>
      ) : (
        <>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
            {data.services.map(({ id, status, responseMs, url, login }) => {
              const name = t(`services.names.${id}`);
              const up = status === 'up';
              return (
                <li
                  key={id}
                  data-service={id}
                  data-status={status}
                  title={t(`services.about.${id}`)}
                  className={cn(
                    'flex h-10 items-center gap-2 rounded-md border px-3 text-sm',
                    !up && 'border-destructive',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'size-2 shrink-0 rounded-full',
                      up ? 'bg-emerald-600' : 'bg-destructive',
                    )}
                  />
                  <span className="truncate font-medium">{name}</span>
                  <span
                    className={cn(
                      'ml-auto shrink-0',
                      up ? 'text-muted-foreground' : 'text-destructive',
                    )}
                  >
                    {up && (
                      <span className="sr-only">
                        {t('services.status.up')}{' '}
                      </span>
                    )}
                    {responseMs === null
                      ? t('services.status.down')
                      : t('services.responseTime', { ms: responseMs })}
                  </span>
                  {url && login && <ServiceLogin name={name} login={login} />}
                  {url && (
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={t('services.open', { name })}
                      title={t('services.open', { name })}
                      className="hover:bg-accent -mr-1.5 shrink-0 rounded-md p-1.5"
                    >
                      <ExternalLink aria-hidden className="size-4" />
                    </a>
                  )}
                </li>
              );
            })}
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
