import { type FormEvent, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useFormatter, useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import {
  type ScheduleWindow,
  emptyWindow,
  formToSchedule,
  MAX_WINDOWS_PER_DAY,
  rowsOfDay,
  scheduleToForm,
  type WindowForm,
  type WindowProblem,
} from '#/locations/delivery-schedule';
import type { ApiError } from '#/server/failure';
import { replaceDeliverySchedule } from '#/server/locations.functions';

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

interface DeliveryScheduleEditorProps {
  locationId: string;
  windows: ScheduleWindow[];
}

/**
 * Weekly delivery windows of a store (network time zone) with a capacity
 * each; saved as a whole set. No windows = courier orders need no slot.
 */
export function DeliveryScheduleEditor({
  locationId,
  windows,
}: DeliveryScheduleEditorProps) {
  const t = useTranslations('locations.schedule');
  const common = useTranslations('common');
  const format = useFormatter();
  const replace = useServerFn(replaceDeliverySchedule);
  const [rows, setRows] = useState<WindowForm[]>(() => scheduleToForm(windows));
  const [problems, setProblems] = useState<
    { key: string; problem: WindowProblem }[]
  >([]);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  function patch(key: string, next: Partial<WindowForm>) {
    setSaved(false);
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...next } : row)),
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    setError(null);
    const parsed = formToSchedule(rows);
    if (!parsed.ok) {
      setProblems(parsed.problems);
      return;
    }
    setProblems([]);
    setPending(true);
    try {
      const result = await replace({
        data: { id: locationId, windows: parsed.windows },
      });
      if (result.ok) {
        setRows(scheduleToForm(result.schedule.windows));
        setSaved(true);
      } else {
        setError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  const problemsOf = (key: string) =>
    problems.filter((p) => p.key === key).map((p) => p.problem);

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="flex max-w-xl flex-col gap-3"
      aria-labelledby="delivery-schedule-title"
    >
      <div>
        <h2 id="delivery-schedule-title" className="text-lg font-semibold">
          {t('title')}
        </h2>
        <p className="text-muted-foreground text-sm">{t('hint')}</p>
      </div>
      <FormError error={error} />
      {WEEKDAYS.map((weekday) => {
        // 2024-01-01 is a Monday: ISO weekday N is January N.
        const weekdayName = format.dateTime(
          new Date(Date.UTC(2024, 0, weekday)),
          { weekday: 'long', timeZone: 'UTC' },
        );
        const dayRows = rowsOfDay(rows, weekday);
        return (
          <div key={weekday} className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium capitalize">
                {weekdayName}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={dayRows.length >= MAX_WINDOWS_PER_DAY}
                aria-label={t('addFor', { day: weekdayName })}
                onClick={() => {
                  setSaved(false);
                  setRows((current) => [...current, emptyWindow(weekday)]);
                }}
              >
                {t('add')}
              </Button>
            </div>
            {dayRows.length === 0 && (
              <p className="text-muted-foreground text-sm">{t('noWindows')}</p>
            )}
            {dayRows.map((row, index) => {
              const rowProblems = problemsOf(row.key);
              const label = (field: string) =>
                t('fieldLabel', {
                  field,
                  day: weekdayName,
                  number: index + 1,
                });
              return (
                <div key={row.key} className="flex flex-col gap-1">
                  <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2">
                    <Input
                      aria-label={label(t('from'))}
                      placeholder="10:00"
                      value={row.startsAt}
                      aria-invalid={rowProblems.some(
                        (p) => p === 'time' || p === 'order',
                      )}
                      onChange={(e) =>
                        patch(row.key, { startsAt: e.target.value })
                      }
                    />
                    <Input
                      aria-label={label(t('to'))}
                      placeholder="12:00"
                      value={row.endsAt}
                      aria-invalid={rowProblems.some(
                        (p) => p === 'time' || p === 'order',
                      )}
                      onChange={(e) =>
                        patch(row.key, { endsAt: e.target.value })
                      }
                    />
                    <Input
                      aria-label={label(t('capacity'))}
                      inputMode="numeric"
                      value={row.capacity}
                      aria-invalid={rowProblems.includes('capacity')}
                      onChange={(e) =>
                        patch(row.key, { capacity: e.target.value })
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label={label(t('remove'))}
                      onClick={() => {
                        setSaved(false);
                        setRows((current) =>
                          current.filter((r) => r.key !== row.key),
                        );
                      }}
                    >
                      {t('remove')}
                    </Button>
                  </div>
                  {rowProblems.map((problem) => (
                    <p key={problem} className="text-destructive text-sm">
                      {t(`problems.${problem}`)}
                    </p>
                  ))}
                </div>
              );
            })}
          </div>
        );
      })}
      <div>
        <Button type="submit" disabled={pending}>
          {common('save')}
        </Button>
      </div>
      {saved && !error && (
        <Alert role="status">
          <AlertDescription>{t('saved')}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}
