import type { ApiError } from '#/server/failure';

/** Same limit as the API (MEDIA_LIMITS.maxBytes): a larger file is refused before it is sent. */
export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;

/** Types the file input offers; the API detects the real format from the bytes. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Photos per product (the API refuses the 21st). */
export const MAX_PHOTOS = 20;

/** Why a picked file cannot be uploaded, judged by what the browser reports; null when it may be tried. */
export function photoFileProblem(file: {
  type: string;
  size: number;
}): ApiError | null {
  if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) {
    return 'unsupportedImage';
  }
  if (file.size > MAX_PHOTO_BYTES) return 'imageTooLarge';
  return null;
}

/** The ids of `ids` with the item at `index` moved by `delta` places; unchanged when it would leave the list. */
export function moveId(
  ids: readonly string[],
  index: number,
  delta: -1 | 1,
): string[] {
  const target = index + delta;
  const next = [...ids];
  if (index < 0 || index >= ids.length || target < 0 || target >= ids.length) {
    return next;
  }
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}
