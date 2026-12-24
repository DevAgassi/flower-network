import { InvalidWebhookError } from './payment-provider.js';

/** Minor units as a decimal string (`1547.36`), for currencies with 2 digits. */
export function formatAmount(minor: bigint): string {
  const whole = minor / 100n;
  const cents = (minor % 100n).toString().padStart(2, '0');
  return `${whole}.${cents}`;
}

/**
 * A provider's decimal (`100`, `100.5`, `"100.50"`) to minor units, without
 * float math. Absent = null; anything else malformed is an invalid webhook,
 * because the amount check must not be skipped by garbage.
 */
export function parseAmount(value: unknown): bigint | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new InvalidWebhookError();
  }
  const match = /^(\d{1,15})(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) throw new InvalidWebhookError();
  return BigInt(match[1]!) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
}
