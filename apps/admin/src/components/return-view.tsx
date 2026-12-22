import type { ReactNode } from 'react';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { OrderLink } from '#/components/order-link';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { useCurrency } from '#/documents/currency';
import type { ReturnAuthorization } from '#/server/returns.functions';

interface ReturnViewProps {
  ret: ReturnAuthorization;
  locationName: string;
}

/** Read-only return: header and items with decision and cost (costs only for holders of `inventory:costs`, else null). */
export function ReturnView({ ret, locationName }: ReturnViewProps) {
  const t = useTranslations('returns.view');
  const form = useTranslations('returns.form');
  const reasons = useTranslations('returns.reasons');
  const decisions = useTranslations('returns.decisions');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });
  const showCosts = ret.totalCost !== null;

  const fields: [string, ReactNode][] = [
    [t('order'), <OrderLink key="order" number={ret.orderNumber} />],
    [t('location'), locationName],
    [form('reason'), reasons(ret.reason)],
    [form('note'), ret.note ?? '—'],
    [t('createdAt'), dateTime(ret.createdAt)],
    ...(ret.receivedAt
      ? [[t('receivedAt'), dateTime(ret.receivedAt)] as [string, string]]
      : []),
    ...(ret.cancelledAt
      ? [[t('cancelledAt'), dateTime(ret.cancelledAt)] as [string, string]]
      : []),
    ...(ret.state === 'received'
      ? ([
          [t('refundValue'), formatMoney(ret.refundValue, currency)],
          [t('refunded'), formatMoney(ret.refunded, currency)],
          [t('refundDue'), formatMoney(ret.refundDue, currency)],
        ] as [string, string][])
      : []),
    ...(ret.refundWaivedAt
      ? ([
          [
            t('waived'),
            t('waivedAt', {
              date: dateTime(ret.refundWaivedAt),
              by: ret.refundWaivedBy?.name || '—',
            }),
          ],
          [t('waiveNote'), ret.refundWaiveNote ?? '—'],
        ] as [string, string][])
      : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      <dl className="grid max-w-3xl gap-x-6 gap-y-3 sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="whitespace-pre-line">{value}</dd>
          </div>
        ))}
      </dl>
      <section
        aria-labelledby="return-view-items"
        className="flex flex-col gap-3"
      >
        <h2 id="return-view-items" className="text-lg font-medium">
          {form('lines')}
        </h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{form('columns.product')}</TableHead>
              <TableHead>{t('sku')}</TableHead>
              <TableHead className="text-right">
                {form('columns.qty')}
              </TableHead>
              <TableHead>{form('columns.decision')}</TableHead>
              {showCosts && (
                <TableHead className="text-right">{t('cost')}</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {ret.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="font-medium">
                  {item.productName}
                </TableCell>
                <TableCell>{item.sku}</TableCell>
                <TableCell className="text-right">{item.qty}</TableCell>
                <TableCell>{decisions(item.decision)}</TableCell>
                {showCosts && (
                  <TableCell className="text-right">
                    {item.cost === null
                      ? '—'
                      : formatMoney(item.cost, currency)}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
          {ret.totalCost !== null && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={4} className="font-medium">
                  {t('total')}
                </TableCell>
                <TableCell className="text-right font-medium">
                  {formatMoney(ret.totalCost, currency)}
                </TableCell>
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </section>
    </div>
  );
}
