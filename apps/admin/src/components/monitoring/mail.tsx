import { useQuery } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { useFormatter, useTranslations } from 'use-intl';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { getMonitoringMail } from '#/server/monitoring.functions';
import { MONITORING_KEY, Section, Unavailable } from './section';

/** The latest mail Mailpit caught. Not there when Mailpit is not configured. */
export function Mail() {
  const t = useTranslations('monitoring');
  const format = useFormatter();
  const load = useServerFn(getMonitoringMail);
  const { data, isError } = useQuery({
    queryKey: [MONITORING_KEY, 'mail'],
    queryFn: () => load(),
    staleTime: 0,
    refetchInterval: 15_000,
  });

  if (data?.status === 'not_configured') return null;
  return (
    <Section title={t('mail.title')}>
      {isError ? (
        <Unavailable>{t('apiUnavailable')}</Unavailable>
      ) : !data ? (
        <p className="text-muted-foreground">{t('loading')}</p>
      ) : data.status === 'unavailable' ? (
        <Unavailable>{t('mail.unavailable')}</Unavailable>
      ) : data.messages.length === 0 ? (
        <p className="text-muted-foreground">{t('mail.empty')}</p>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">
            {t('mail.shown', {
              shown: data.messages.length,
              total: data.total,
            })}
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('mail.columns.time')}</TableHead>
                <TableHead>{t('mail.columns.to')}</TableHead>
                <TableHead>{t('mail.columns.subject')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.messages.map((message) => {
                const subject = message.subject || t('mail.noSubject');
                return (
                  <TableRow key={message.id}>
                    <TableCell>
                      {format.dateTime(new Date(message.createdAt), {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </TableCell>
                    <TableCell>{message.to.join(', ')}</TableCell>
                    <TableCell className="font-medium">
                      {message.url ? (
                        <a
                          href={message.url}
                          target="_blank"
                          rel="noreferrer"
                          className="underline underline-offset-4"
                        >
                          {subject}
                        </a>
                      ) : (
                        subject
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </>
      )}
    </Section>
  );
}
