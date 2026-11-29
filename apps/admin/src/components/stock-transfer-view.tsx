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
import type { StockTransfer } from '#/server/stock-transfers.functions';
import { missingQty } from '#/stock/transfers';

interface StockTransferViewProps {
  transfer: StockTransfer;
  locationName: (id: string) => string;
  /** The user holds `inventory:costs`: loss costs are shown. */
  showCosts: boolean;
}

/** Read-only transfer: header, a status hint, lines with sent, received and missing. Costs are the API's saved values. */
export function StockTransferView({
  transfer,
  locationName,
  showCosts,
}: StockTransferViewProps) {
  const t = useTranslations('stockTransfers.view');
  const form = useTranslations('stockTransfers.form');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  const dated = (label: string, iso: string | null): [string, string][] =>
    iso ? [[label, dateTime(iso)]] : [];
  const fields: [string, string][] = [
    [form('from'), locationName(transfer.fromLocationId)],
    [form('to'), locationName(transfer.toLocationId)],
    [t('createdAt'), dateTime(transfer.createdAt)],
    ...dated(t('shippedAt'), transfer.shippedAt),
    ...dated(t('receivedAt'), transfer.receivedAt),
    ...dated(t('closedAt'), transfer.closedAt),
    ...dated(t('cancelledAt'), transfer.cancelledAt),
    [form('note'), transfer.note ?? '—'],
    ...(transfer.closeNote
      ? [[t('closeNote'), transfer.closeNote] as [string, string]]
      : []),
    ...(showCosts && transfer.lossCost !== null
      ? [
          [t('lossCost'), formatMoney(transfer.lossCost, currency)] as [
            string,
            string,
          ],
        ]
      : []),
  ];
  const received = transfer.receivedAt !== null;

  return (
    <div className="flex flex-col gap-6">
      {transfer.status === 'shipped' && (
        <p className="text-muted-foreground">{t('inTransit')}</p>
      )}
      {transfer.status === 'received' && (
        <p className="text-muted-foreground">{t('awaitingReview')}</p>
      )}
      <dl className="grid max-w-3xl gap-x-6 gap-y-3 sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="whitespace-pre-line">{value}</dd>
          </div>
        ))}
      </dl>
      <section
        aria-labelledby="transfer-view-lines"
        className="flex flex-col gap-3"
      >
        <h2 id="transfer-view-lines" className="text-lg font-medium">
          {form('lines')}
        </h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{form('columns.product')}</TableHead>
              <TableHead>{form('columns.sku')}</TableHead>
              <TableHead className="text-right">{t('columns.sent')}</TableHead>
              {received && (
                <>
                  <TableHead className="text-right">
                    {t('columns.received')}
                  </TableHead>
                  <TableHead className="text-right">
                    {t('columns.missing')}
                  </TableHead>
                  {showCosts && (
                    <TableHead className="text-right">
                      {t('columns.lossCost')}
                    </TableHead>
                  )}
                </>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {transfer.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="font-medium">
                  {item.productName}
                </TableCell>
                <TableCell>{item.sku}</TableCell>
                <TableCell className="text-right">{item.qtySent}</TableCell>
                {received && (
                  <>
                    <TableCell className="text-right">
                      {item.qtyReceived ?? '—'}
                    </TableCell>
                    <TableCell className="text-right">
                      {item.qtyReceived === null
                        ? '—'
                        : missingQty(item.qtySent, item.qtyReceived)}
                    </TableCell>
                    {showCosts && (
                      <TableCell className="text-right">
                        {item.lossCost === null
                          ? '—'
                          : formatMoney(item.lossCost, currency)}
                      </TableCell>
                    )}
                  </>
                )}
              </TableRow>
            ))}
          </TableBody>
          {received && showCosts && transfer.lossCost !== null && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={5} className="font-medium">
                  {t('total')}
                </TableCell>
                <TableCell className="text-right font-medium">
                  {formatMoney(transfer.lossCost, currency)}
                </TableCell>
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </section>
    </div>
  );
}
