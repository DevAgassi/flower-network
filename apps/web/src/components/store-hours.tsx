import { Fragment } from 'react';
import { useTranslations } from 'use-intl';
import type { StoreOption } from '#/catalog/catalog.functions';
import {
  type NetworkClock,
  hoursSpans,
  nextOpening,
} from '#/catalog/store-hours';

/** Says when a store can be visited next ("Today until 20:00"); null without hours. */
export function useNextOpening() {
  const t = useTranslations('home.shops');
  const tDay = useTranslations('weekday');
  return (
    hours: StoreOption['hours'],
    clock: NetworkClock,
  ): { text: string; today: boolean } | null => {
    const opening = nextOpening(hours, clock);
    if (!opening) return null;
    const { time } = opening;
    if (opening.kind !== 'weekday') {
      return {
        text: t(opening.kind, { time }),
        today: opening.kind !== 'tomorrow',
      };
    }
    const day = tDay(String(opening.weekday) as '1');
    return { text: t('weekday', { day, time }), today: false };
  };
}

/** Opening hours by days, equal days joined. */
function useHoursRows(hours: StoreOption['hours']) {
  const tw = useTranslations('weekday');
  const day = (weekday: number) => tw(String(weekday) as '1');
  return hoursSpans(hours).map(({ from, to, opensAt, closesAt }) => ({
    days: from === to ? day(from) : `${day(from)}–${day(to)}`,
    time: `${opensAt}–${closesAt}`,
  }));
}

/** Opening hours in one line; nothing when none are set. */
export function StoreHours({
  hours,
  className,
}: {
  hours: StoreOption['hours'];
  className: string;
}) {
  const t = useTranslations('checkout');
  const rows = useHoursRows(hours);
  if (rows.length === 0) return null;
  return (
    <span className={className}>
      {t('hours')}: {rows.map(({ days, time }) => `${days} ${time}`).join(', ')}
    </span>
  );
}

/** Opening hours as a small table; nothing when none are set. */
export function StoreHoursTable({ hours }: { hours: StoreOption['hours'] }) {
  const rows = useHoursRows(hours);
  if (rows.length === 0) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-[15px]">
      {rows.map(({ days, time }) => (
        <Fragment key={`${days} ${time}`}>
          <dt>{days}</dt>
          <dd>{time}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
