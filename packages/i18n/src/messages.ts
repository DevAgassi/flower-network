/** A nested message catalog: strings at the leaves. */
export interface Messages {
  [key: string]: string | Messages;
}

function isMessages(value: unknown): value is Messages {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Merges a translation over the base (English) catalog: the override wins
 * where it has a string, the base fills the missing keys. No mutation.
 */
export function mergeMessages(base: Messages, override: Messages): Messages {
  const result: Messages = {};
  for (const [key, baseValue] of Object.entries(base)) {
    const overrideValue = override[key];
    if (isMessages(baseValue)) {
      result[key] = mergeMessages(
        baseValue,
        isMessages(overrideValue) ? overrideValue : {},
      );
    } else {
      result[key] =
        typeof overrideValue === 'string' ? overrideValue : baseValue;
    }
  }
  return result;
}
