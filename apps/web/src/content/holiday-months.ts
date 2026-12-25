/** Holidays of one month, with their days written in the language. */
export interface HolidayMonth<T> {
  /** `2027-03` */
  id: string;
  /** "March 2027" */
  name: string;
  holidays: (T & { dayText: string })[];
}

/** Groups holidays that are already in the order of their dates (CNT-05). */
export function byMonth<T extends { date: string }>(
  holidays: readonly T[],
  locale: string,
): HolidayMonth<T>[] {
  // A date is a day without a time: read and written in UTC, it cannot shift.
  const day = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
  const month = new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const months: HolidayMonth<T>[] = [];
  for (const holiday of holidays) {
    const id = holiday.date.slice(0, 7);
    const date = new Date(holiday.date);
    let last = months.at(-1);
    if (last?.id !== id) {
      const name = month.format(date);
      last = {
        id,
        name: name.charAt(0).toLocaleUpperCase(locale) + name.slice(1),
        holidays: [],
      };
      months.push(last);
    }
    last.holidays.push({ ...holiday, dayText: day.format(date) });
  }
  return months;
}
