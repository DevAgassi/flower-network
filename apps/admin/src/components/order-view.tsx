import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { useAdjustmentLabel } from '#/components/adjustment-label';
import { useCurrency } from '#/documents/currency';
import type { StaffOrder } from '#/server/orders.functions';

interface OrderViewProps {
  order: StaffOrder;
  storeName: string;
  /** The user may open customer accounts (`customers:read`). */
  canReadCustomers: boolean;
}

/** Read-only order: summary, delivery, lines and totals (costs only for holders of `inventory:costs`, else null). */
export function OrderView({
  order,
  storeName,
  canReadCustomers,
}: OrderViewProps) {
  const t = useTranslations('orders.view');
  const states = useTranslations('pos.orders.states');
  const paymentStates = useTranslations('refunds.paymentStates');
  const shipmentStates = useTranslations('orders.shipmentStates');
  const channels = useTranslations('analytics.channels');
  const adjustmentLabel = useAdjustmentLabel(order.items);
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const money = (amount: string) => formatMoney(amount, currency);
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  const { contact, shipment } = order;
  // A counter sale is handed over at once: its shipment says nothing new.
  const counterSale = order.channel === 'pos';
  const showCosts = order.items.some((item) => item.cost !== null);

  let account: ReactNode = null;
  if (canReadCustomers && order.customerId) {
    account = (
      <Link
        to="/customers/$id"
        params={{ id: order.customerId }}
        className="underline underline-offset-4"
      >
        {t('openAccount')}
      </Link>
    );
  } else if (canReadCustomers && contact) {
    // A guest order: the buyer may still have an account with this email or,
    // without one, with this phone.
    account = (
      <Link
        to="/customers"
        search={{ q: contact.email ?? contact.phone }}
        className="underline underline-offset-4"
      >
        {t('findAccount')}
      </Link>
    );
  }

  const summary: [string, ReactNode][] = [
    [t('state'), states(order.state)],
    [t('payment'), paymentStates(order.paymentState)],
    [t('paymentMethod'), t(`paymentMethods.${order.paymentMethod}`)],
    [t('placedAt'), dateTime(order.placedAt)],
    [t('store'), storeName],
    [t('channel'), channels(order.channel)],
  ];
  if (order.state === 'placed' && order.paymentExpiresAt) {
    summary.push([t('payBefore'), dateTime(order.paymentExpiresAt)]);
  }
  if (contact) {
    summary.push(
      [t('buyer'), contact.name],
      [t('phone'), contact.phone],
      [t('email'), contact.email ?? '—'],
    );
  }
  if (account) summary.push([t('account'), account]);

  const delivery: [string, ReactNode][] = [
    [
      t('method'),
      shipment.method === 'pickup' ? t('methods.pickup') : t('methods.courier'),
    ],
    [t('shipmentState'), shipmentStates(shipment.state)],
  ];
  if (shipment.address) delivery.push([t('address'), shipment.address]);
  if (shipment.slotStart && shipment.slotEnd) {
    delivery.push([
      t('slot'),
      `${dateTime(shipment.slotStart)}–${format.dateTime(new Date(shipment.slotEnd), { timeStyle: 'short' })}`,
    ]);
  }
  // A closed order keeps its deadline, but nobody waits for the pickup any more.
  if (
    order.pickupExpiresAt &&
    (order.state === 'ready_for_pickup' || order.state === 'pickup_expired')
  ) {
    delivery.push([t('pickupUntil'), dateTime(order.pickupExpiresAt)]);
  }
  if (shipment.recipient) {
    delivery.push([
      t('recipient'),
      `${shipment.recipient.name}, ${shipment.recipient.phone}`,
    ]);
  }
  if (shipment.isAnonymous) {
    delivery.push([t('anonymous'), t('anonymousHint')]);
  }
  if (shipment.cardMessage) delivery.push([t('card'), shipment.cardMessage]);

  const totals: [string, string][] = [[t('goods'), order.itemTotal]];
  for (const adjustment of order.adjustments) {
    totals.push([adjustmentLabel(adjustment), adjustment.amount]);
  }

  return (
    <div className="flex flex-col gap-6">
      <Fields fields={summary} />
      {!counterSale && (
        <section
          aria-labelledby="order-delivery"
          className="flex flex-col gap-3"
        >
          <h2 id="order-delivery" className="text-lg font-medium">
            {t('delivery')}
          </h2>
          <Fields fields={delivery} />
        </section>
      )}
      <section aria-labelledby="order-lines" className="flex flex-col gap-3">
        <h2 id="order-lines" className="text-lg font-medium">
          {t('lines')}
        </h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.product')}</TableHead>
              <TableHead>{t('columns.sku')}</TableHead>
              <TableHead className="text-right">{t('columns.qty')}</TableHead>
              <TableHead className="text-right">{t('columns.price')}</TableHead>
              <TableHead className="text-right">
                {t('columns.discount')}
              </TableHead>
              <TableHead className="text-right">{t('columns.total')}</TableHead>
              {showCosts && (
                <TableHead className="text-right">
                  {t('columns.cost')}
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {order.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <span className="font-medium">{item.productName}</span>
                  {item.components.length > 0 && (
                    <ul className="text-muted-foreground text-sm">
                      {item.components.map((component) => (
                        <li key={component.variantId}>
                          {component.productName} × {component.qty}
                        </li>
                      ))}
                    </ul>
                  )}
                </TableCell>
                <TableCell>{item.sku ?? '—'}</TableCell>
                <TableCell className="text-right">{item.qty}</TableCell>
                <TableCell className="text-right">
                  {money(item.unitPrice)}
                </TableCell>
                <TableCell className="text-right">
                  {item.adjustmentTotal === '0'
                    ? '—'
                    : money(item.adjustmentTotal)}
                </TableCell>
                <TableCell className="text-right">
                  {money(item.total)}
                </TableCell>
                {showCosts && (
                  <TableCell className="text-right">
                    {item.cost === null ? '—' : money(item.cost)}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <dl className="grid max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1 self-end">
          {totals.map(([label, amount], index) => (
            <div key={index} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right">{money(amount)}</dd>
            </div>
          ))}
          <dt className="font-semibold">{t('total')}</dt>
          <dd className="text-right font-semibold" data-testid="order-total">
            {money(order.total)}
          </dd>
          <dt className="text-muted-foreground">{t('paid')}</dt>
          <dd className="text-right">{money(order.paymentTotal)}</dd>
          {order.refundTotal !== '0' && (
            <>
              <dt className="text-muted-foreground">{t('refunded')}</dt>
              <dd className="text-right">{money(order.refundTotal)}</dd>
            </>
          )}
        </dl>
      </section>
    </div>
  );
}

function Fields({ fields }: { fields: [string, ReactNode][] }) {
  return (
    <dl className="grid max-w-3xl gap-x-6 gap-y-3 sm:grid-cols-2">
      {fields.map(([label, value]) => (
        <div key={label}>
          <dt className="text-muted-foreground text-sm">{label}</dt>
          <dd className="whitespace-pre-line">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
