export type PromotionStatus =
  'inactive' | 'scheduled' | 'expired' | 'usedUp' | 'running';

interface StatusInput {
  active: boolean;
  startsAt: string | null;
  expiresAt: string | null;
  usageLimit: number | null;
  usageCount: number;
}

/**
 * Where a promotion stands now, computed in the browser from its summary.
 * First match wins: switched off, starts later, ended, usage limit reached,
 * otherwise running. A period ends at `expiresAt` (exclusive) and starts at
 * `startsAt` (inclusive).
 */
export function promotionStatus(
  promotion: StatusInput,
  now: Date,
): PromotionStatus {
  if (!promotion.active) return 'inactive';
  if (promotion.startsAt && new Date(promotion.startsAt) > now) {
    return 'scheduled';
  }
  if (promotion.expiresAt && new Date(promotion.expiresAt) <= now) {
    return 'expired';
  }
  if (
    promotion.usageLimit !== null &&
    promotion.usageCount >= promotion.usageLimit
  ) {
    return 'usedUp';
  }
  return 'running';
}
