import { useFormatter, useTranslations } from 'use-intl';
import { Input } from '#/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select';
import {
  type DayForm,
  type DayMode,
  type HoursProblem,
} from '#/locations/hours';

const MODES: readonly DayMode[] = ['closed', 'open', 'allDay'];

interface HoursEditorProps {
  days: DayForm[];
  problems: { weekday: number; problem: HoursProblem }[];
  onChange: (days: DayForm[]) => void;
}

/** Seven rows, Monday first: closed, open from-to, or 24 h. Weekday names come from `Intl`, not from the catalog. */
export function HoursEditor({ days, problems, onChange }: HoursEditorProps) {
  const t = useTranslations('locations.hours');
  const format = useFormatter();

  function patch(weekday: number, next: Partial<DayForm>) {
    onChange(
      days.map((day) => (day.weekday === weekday ? { ...day, ...next } : day)),
    );
  }

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm leading-none font-medium">{t('title')}</legend>
      <p className="text-muted-foreground text-sm">{t('hint')}</p>
      {days.map((day) => {
        // 2024-01-01 is a Monday: ISO weekday N is January N.
        const weekdayName = format.dateTime(
          new Date(Date.UTC(2024, 0, day.weekday)),
          { weekday: 'long', timeZone: 'UTC' },
        );
        const problem = problems.find((p) => p.weekday === day.weekday);
        return (
          <div key={day.weekday} className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-32 text-sm capitalize">{weekdayName}</span>
              <Select
                value={day.mode}
                onValueChange={(mode) =>
                  patch(day.weekday, { mode: mode as DayMode })
                }
              >
                <SelectTrigger
                  aria-label={weekdayName}
                  className="w-36"
                  size="sm"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MODES.map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {t(`modes.${mode}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {day.mode === 'open' && (
                <>
                  <Input
                    type="time"
                    aria-label={t('opens', { day: weekdayName })}
                    className="w-32"
                    value={day.opens}
                    required
                    onChange={(event) =>
                      patch(day.weekday, { opens: event.target.value })
                    }
                  />
                  <span aria-hidden="true">-</span>
                  <Input
                    type="time"
                    aria-label={t('closes', { day: weekdayName })}
                    className="w-32"
                    value={day.closes}
                    required
                    onChange={(event) =>
                      patch(day.weekday, { closes: event.target.value })
                    }
                  />
                </>
              )}
            </div>
            {problem && (
              <p role="alert" className="text-destructive text-sm">
                {t(`problems.${problem.problem}`, { day: weekdayName })}
              </p>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}
