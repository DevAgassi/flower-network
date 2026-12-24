import { useTranslations } from 'use-intl';
import type { StoreOption } from '#/catalog/catalog.functions';
import { hoursSpans } from '#/catalog/store-hours';

/** Opening hours in one line, equal days joined; nothing when none are set. */
export function StoreHours({
  hours,
  className,
}: {
  hours: StoreOption['hours'];
  className: string;
}) {
  const t = useTranslations('checkout');
  const tw = useTranslations('weekday');
  if (hours.length === 0) return null;
  const day = (weekday: number) => tw(String(weekday) as '1');
  return (
    <span className={className}>
      {t('hours')}:{' '}
      {hoursSpans(hours)
        .map(({ from, to, opensAt, closesAt }) => {
          const days = from === to ? day(from) : `${day(from)}–${day(to)}`;
          return `${days} ${opensAt}–${closesAt}`;
        })
        .join(', ')}
    </span>
  );
}
