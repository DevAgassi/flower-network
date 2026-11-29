/** Helpers between `<input type="datetime-local">` (local time, no zone) and ISO UTC strings of the API. */

const pad = (value: number, width = 2) => String(value).padStart(width, '0');

/** ISO UTC → `YYYY-MM-DDTHH:mm` in the browser's local time zone; '' for an unparsable value. */
export function toDateTimeLocal(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return (
    `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

/** Local `datetime-local` value → ISO UTC; '' (or an unparsable value) → null. */
export function fromDateTimeLocal(value: string): string | null {
  if (value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function isInFuture(iso: string, now = new Date()): boolean {
  return new Date(iso).getTime() > now.getTime();
}

/**
 * The `receivedAt` to send on save: the original ISO unchanged while the field
 * still shows it (the field has no seconds, so re-parsing would rewrite it),
 * otherwise what the user typed.
 */
export function receivedAtForSave(
  text: string,
  originalIso: string | null | undefined,
): string | null {
  if (originalIso && text === toDateTimeLocal(originalIso)) return originalIso;
  return fromDateTimeLocal(text);
}
