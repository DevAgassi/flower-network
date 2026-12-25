import type { ApiSchemas } from '@flower/api-client';
import { useTranslations } from 'use-intl';

type Adjustment = Pick<
  ApiSchemas['StaffOrderAdjustment'],
  'orderItemId' | 'sourceType' | 'label' | 'reason' | 'note' | 'approvedBy'
>;

/**
 * Names a discount or a charge of an order for staff: a manual one by its
 * reason, with the line it is on, the cashier's note and the manager who
 * allowed it (POS-06); delivery and promotions by their own names.
 */
export function useAdjustmentLabel(
  items: readonly { id: string; productName: string }[],
): (adjustment: Adjustment) => string {
  const t = useTranslations('orders.adjustments');
  return ({ orderItemId, sourceType, label, reason, note, approvedBy }) => {
    if (sourceType === 'shipping') return t('delivery');
    const item = items.find((candidate) => candidate.id === orderItemId);
    return [
      reason === null ? label : t(`reasons.${reason}`),
      item?.productName,
      note,
      approvedBy === null ? null : t('approvedBy', { name: approvedBy }),
    ]
      .filter((part) => part)
      .join(' · ');
  };
}
