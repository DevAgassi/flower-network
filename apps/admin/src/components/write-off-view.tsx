import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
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
import type { WriteOff } from '#/server/write-offs.functions';

interface WriteOffViewProps {
  writeOff: WriteOff;
  locationName: string;
  /** The user holds `inventory:costs`: line costs, batch unit costs and the total are shown. */
  showCosts: boolean;
}

/** Read-only write-off: header and lines with reason, chosen batch, cost and the batch shares the pieces came from. */
export function WriteOffView({
  writeOff,
  locationName,
  showCosts,
}: WriteOffViewProps) {
  const t = useTranslations('writeOffs.view');
  const form = useTranslations('writeOffs.form');
  const reasons = useTranslations('writeOffs.reasons');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });
  const date = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium' });

  const dated = (label: string, iso: string | null): [string, string][] =>
    iso ? [[label, dateTime(iso)]] : [];
  const fields: [string, string][] = [
    [form('location'), locationName],
    [t('createdAt'), dateTime(writeOff.createdAt)],
    ...dated(t('postedAt'), writeOff.postedAt),
    ...dated(t('cancelledAt'), writeOff.cancelledAt),
    [form('note'), writeOff.note ?? '—'],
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
        aria-labelledby="write-off-view-lines"
        className="flex flex-col gap-3"
      >
        <h2 id="write-off-view-lines" className="text-lg font-medium">
          {form('lines')}
        </h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{form('columns.product')}</TableHead>
              <TableHead>{form('columns.sku')}</TableHead>
              <TableHead className="text-right">
                {form('columns.qty')}
              </TableHead>
              <TableHead>{form('columns.reason')}</TableHead>
              <TableHead>{form('columns.batch')}</TableHead>
              {writeOff.status === 'posted' && (
                <TableHead>{t('columns.takenFrom')}</TableHead>
              )}
              {showCosts && (
                <TableHead className="text-right">
                  {t('columns.cost')}
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {writeOff.items.map((item) => {
              const pinned = item.batchId
                ? item.batches.find((share) => share.batchId === item.batchId)
                : undefined;
              return (
                <TableRow key={item.id}>
                  <TableCell className="font-medium">
                    {item.productName}
                  </TableCell>
                  <TableCell>{item.sku}</TableCell>
                  <TableCell className="text-right">{item.qty}</TableCell>
                  <TableCell>{reasons(item.reason)}</TableCell>
                  <TableCell>
                    {item.batchId === null
                      ? form('fifo')
                      : pinned
                        ? t('batchOf', { date: date(pinned.receivedAt) })
                        : t('batchId', { id: item.batchId.slice(0, 8) })}
                  </TableCell>
                  {writeOff.status === 'posted' && (
                    <TableCell>
                      <ul className="flex flex-col gap-1 text-sm">
                        {item.batches.map((share) => (
                          <li key={share.batchId}>
                            {t('share', {
                              date: date(share.receivedAt),
                              qty: share.qty,
                            })}
                            {showCosts && share.unitCost !== null
                              ? ` · ${formatMoney(share.unitCost, currency)}`
                              : ''}
                          </li>
                        ))}
                      </ul>
                    </TableCell>
                  )}
                  {showCosts && (
                    <TableCell className="text-right">
                      {item.cost === null
                        ? '—'
                        : formatMoney(item.cost, currency)}
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
          {showCosts && writeOff.totalCost !== null && (
            <TableFooter>
              <TableRow>
                <TableCell
                  colSpan={writeOff.status === 'posted' ? 6 : 5}
                  className="font-medium"
                >
                  {t('total')}
                </TableCell>
                <TableCell className="text-right font-medium">
                  {formatMoney(writeOff.totalCost, currency)}
                </TableCell>
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </section>
    </div>
  );
}
