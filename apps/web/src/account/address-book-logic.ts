// Pure helpers of the address book (IAM-06): the account page and the
// checkout share them. No server-only imports, so unit tests can load this file.

/** The limit of the API for each of the two lists. */
export const MAX_SAVED_ENTRIES = 20;

/** Why a change of the address book was refused, in terms the UI can show. */
export type BookErrorCode = 'signed_out' | 'invalid' | 'full' | 'gone';

/** Code for a refused write; null when the caller must treat it as a failure. */
export function bookErrorCode(status: number): BookErrorCode | null {
  if (status === 401) return 'signed_out';
  if (status === 400) return 'invalid';
  if (status === 409) return 'full';
  if (status === 404) return 'gone';
  return null;
}

/** The entry on one line of a list or a select. */
export function addressText(entry: {
  label: string | null;
  address: string;
}): string {
  return entry.label ? `${entry.label}: ${entry.address}` : entry.address;
}

/**
 * The saved address the form holds now, if any. Derived from the fields, so
 * an edit of the text or the pin makes it a new address at once.
 */
export function findSavedAddress<
  T extends { address: string; latitude: number; longitude: number },
>(
  saved: readonly T[],
  address: string,
  point: { latitude: number; longitude: number } | null,
): T | undefined {
  if (!point) return undefined;
  return saved.find(
    (entry) =>
      entry.address === address.trim() &&
      entry.latitude === point.latitude &&
      entry.longitude === point.longitude,
  );
}

/** The saved recipient the form holds now, if any. */
export function findSavedRecipient<T extends { name: string; phone: string }>(
  saved: readonly T[],
  name: string,
  phone: string,
): T | undefined {
  return saved.find(
    (entry) => entry.name === name.trim() && entry.phone === phone.trim(),
  );
}

/** The list with a saved entry: in its place when it was there, else first (newest first). */
export function withEntry<T extends { id: string }>(
  list: readonly T[],
  entry: T,
): T[] {
  return list.some((item) => item.id === entry.id)
    ? list.map((item) => (item.id === entry.id ? entry : item))
    : [entry, ...list];
}
