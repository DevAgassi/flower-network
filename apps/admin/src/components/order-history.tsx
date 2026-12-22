import { useFormatter, useTranslations } from 'use-intl';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import type { StateChange } from '#/server/orders.functions';

/** Who moved the order, its payments, shipment, returns and refunds, and when; oldest first. */
export function OrderHistory({ changes }: { changes: StateChange[] }) {
  const t = useTranslations('orders.history');
  const format = useFormatter();
  const stateLabel = useStateLabel();

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('when')}</TableHead>
          <TableHead>{t('what')}</TableHead>
          <TableHead>{t('change')}</TableHead>
          <TableHead>{t('who')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {changes.map((change) => (
          <TableRow key={change.id}>
            <TableCell>
              {format.dateTime(new Date(change.createdAt), {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </TableCell>
            <TableCell>
              {change.field === 'payment_state'
                ? t('entities.order_payment')
                : t(`entities.${change.entityType}`)}
            </TableCell>
            <TableCell>
              {change.previousState === null
                ? stateLabel(change, change.nextState)
                : `${stateLabel(change, change.previousState)} → ${stateLabel(change, change.nextState)}`}
            </TableCell>
            <TableCell>{change.actor?.name || t('system')}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** The API sends states of five machines as text; one this build does not know is shown as it is. */
function useStateLabel() {
  const order = useTranslations('pos.orders.states');
  const orderPayment = useTranslations('refunds.paymentStates');
  const payment = useTranslations('orders.paymentRecordStates');
  const shipment = useTranslations('orders.shipmentStates');
  const returned = useTranslations('returns.states');
  const refund = useTranslations('refunds.states');

  return (
    { entityType, field }: Pick<StateChange, 'entityType' | 'field'>,
    state: string,
  ): string => {
    const label = (t: { has: (key: never) => boolean }) =>
      t.has(state as never)
        ? (t as unknown as (key: string) => string)(state)
        : state;
    if (field === 'payment_state') return label(orderPayment);
    switch (entityType) {
      case 'order':
        return label(order);
      case 'payment':
        return label(payment);
      case 'shipment':
        return label(shipment);
      case 'return':
        return label(returned);
      case 'refund':
        return label(refund);
    }
  };
}
