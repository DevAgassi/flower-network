import { useId, useState } from 'react';
import { useTranslations } from 'use-intl';
import { Pill } from '#/components/choice';
import { FieldError } from '#/components/form-field';
import type { SlotGroup } from './checkout-logic';

/** The delivery time: the day first, then the hours of that day. */
export function SlotPicker({
  groups,
  chosen,
  onChoose,
  error,
}: {
  groups: SlotGroup[];
  /** `startsAt` of the chosen slot. */
  chosen: string | null;
  onChoose: (startsAt: string) => void;
  error: string | null;
}) {
  const t = useTranslations('checkout');
  const id = useId();
  const [picked, setPicked] = useState<string | null>(null);
  const open = (group: SlotGroup) => group.slots.some((s) => s.available);
  const free = groups.filter(open);
  // The slots are read again after a refusal: a day may be gone or full.
  const day =
    free.find((g) => g.dateKey === picked) ??
    free.find((g) => g.slots.some((s) => s.startsAt === chosen)) ??
    free[0];

  return (
    <div
      role="group"
      aria-labelledby={id}
      tabIndex={-1}
      data-invalid={error ? true : undefined}
      className="flex min-w-0 scroll-my-24 flex-col gap-3 border-t border-line pt-4 outline-none"
    >
      <h3 id={id} className="font-medium">
        {t('slot')}
      </h3>
      {day ? (
        <>
          <div
            role="group"
            aria-label={t('day')}
            className="swipe-row -mx-4 -my-1 gap-2 px-4 py-1 md:mx-0 md:flex-wrap md:px-0"
          >
            {groups.map((group) => (
              <Pill
                key={group.dateKey}
                chosen={group === day}
                disabled={!open(group)}
                onClick={() => setPicked(group.dateKey)}
              >
                {group.dateText}
              </Pill>
            ))}
          </div>
          <div
            role="group"
            aria-label={day.dateText}
            className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2"
          >
            {day.slots.map((slot) => (
              <Pill
                key={slot.startsAt}
                chosen={slot.startsAt === chosen}
                disabled={!slot.available}
                onClick={() => onChoose(slot.startsAt)}
              >
                {slot.label}
              </Pill>
            ))}
          </div>
          {error && <FieldError>{error}</FieldError>}
        </>
      ) : (
        <FieldError>{t('noFreeSlots')}</FieldError>
      )}
    </div>
  );
}
