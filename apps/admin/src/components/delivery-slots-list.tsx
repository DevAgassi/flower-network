import { useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useFormatter, useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import type { ApiError } from '#/server/failure';
import {
  type DeliverySlot,
  overrideSlotCapacity,
} from '#/server/locations.functions';

interface DeliverySlotsListProps {
  locationId: string;
  slots: DeliverySlot[];
}

/**
 * The next 14 days of delivery slots: booked / capacity per slot and a
 * capacity override (0 closes the slot, reset takes the schedule's again).
 * Day and time are shown in the network time zone.
 */
export function DeliverySlotsList({
  locationId,
  slots: initial,
}: DeliverySlotsListProps) {
  const t = useTranslations('locations.slots');
  const format = useFormatter();
  const override = useServerFn(overrideSlotCapacity);
  const [slots, setSlots] = useState(initial);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [pendingStart, setPendingStart] = useState<string | null>(null);

  async function save(slot: DeliverySlot, capacity: number | null) {
    setError(null);
    setPendingStart(slot.startsAt);
    try {
      const result = await override({
        data: { id: locationId, startsAt: slot.startsAt, capacity },
      });
      if (result.ok) {
        setSlots((current) =>
          current.map((s) => (s.startsAt === slot.startsAt ? result.slot : s)),
        );
        setDrafts(({ [slot.startsAt]: _done, ...rest }) => rest);
      } else {
        setError(result.error);
      }
    } finally {
      setPendingStart(null);
    }
  }

  const time = (iso: string) =>
    format.dateTime(new Date(iso), { hour: '2-digit', minute: '2-digit' });
  const dayOf = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'full' });

  const days: { day: string; slots: DeliverySlot[] }[] = [];
  for (const slot of slots) {
    const day = dayOf(slot.startsAt);
    const last = days[days.length - 1];
    if (last?.day === day) last.slots.push(slot);
    else days.push({ day, slots: [slot] });
  }

  return (
    <section
      className="flex max-w-xl flex-col gap-3"
      aria-labelledby="delivery-slots-title"
    >
      <div>
        <h2 id="delivery-slots-title" className="text-lg font-semibold">
          {t('title')}
        </h2>
        <p className="text-muted-foreground text-sm">{t('hint')}</p>
      </div>
      <FormError error={error} />
      {days.length === 0 && <p className="text-sm">{t('empty')}</p>}
      {days.map(({ day, slots: daySlots }) => (
        <div key={day} className="flex flex-col gap-2">
          <h3 className="text-sm font-medium capitalize">{day}</h3>
          {daySlots.map((slot) => {
            const range = `${time(slot.startsAt)}–${time(slot.endsAt)}`;
            const draft = drafts[slot.startsAt];
            const parsed =
              draft !== undefined && /^\d{1,4}$/.test(draft.trim())
                ? Number(draft)
                : null;
            const valid = parsed !== null && parsed <= 1000;
            return (
              <div
                key={slot.startsAt}
                className="grid grid-cols-[8rem_1fr_6rem_auto_auto] items-center gap-2 text-sm"
              >
                <span>{range}</span>
                <span>
                  {t('booked', {
                    booked: slot.booked,
                    capacity: slot.capacity,
                  })}
                  {slot.overridden && (
                    <span className="text-muted-foreground">
                      {' '}
                      · {t('overridden')}
                    </span>
                  )}
                </span>
                <Input
                  aria-label={t('overrideLabel', { range, day })}
                  inputMode="numeric"
                  placeholder={String(slot.capacity)}
                  value={draft ?? ''}
                  onChange={(e) =>
                    setDrafts((current) => ({
                      ...current,
                      [slot.startsAt]: e.target.value,
                    }))
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={!valid || pendingStart === slot.startsAt}
                  onClick={() => void save(slot, parsed)}
                >
                  {t('set')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={!slot.overridden || pendingStart === slot.startsAt}
                  onClick={() => void save(slot, null)}
                >
                  {t('reset')}
                </Button>
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}
