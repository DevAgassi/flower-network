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
import type { GoodsReceipt } from '#/server/goods-receipts.functions';

interface GoodsReceiptViewProps {
  receipt: GoodsReceipt;
  locationName: string;
}

/** Read-only receipt: header fields and lines. Totals are the API's saved values. */
export function GoodsReceiptView({
  receipt,
  locationName,
}: GoodsReceiptViewProps) {
  const t = useTranslations('goodsReceipts.view');
  const columns = useTranslations('goodsReceipts.form.columns');
  const form = useTranslations('goodsReceipts.form');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  const fields: [string, string][] = [
    [form('supplier'), receipt.supplier.name],
    [form('location'), locationName],
    [form('supplierDocument'), receipt.supplierDocument ?? '—'],
    [
      form('receivedAt'),
      receipt.receivedAt ? dateTime(receipt.receivedAt) : '—',
    ],
    [t('createdAt'), dateTime(receipt.createdAt)],
    ...(receipt.postedAt
      ? ([[t('postedAt'), dateTime(receipt.postedAt)]] as [string, string][])
      : []),
    ...(receipt.cancelledAt
      ? ([[t('cancelledAt'), dateTime(receipt.cancelledAt)]] as [
          string,
          string,
        ][])
      : []),
    [form('note'), receipt.note ?? '—'],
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
        aria-labelledby="receipt-view-lines"
        className="flex flex-col gap-3"
      >
        <h2 id="receipt-view-lines" className="text-lg font-medium">
          {form('lines')}
        </h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{columns('product')}</TableHead>
              <TableHead>{columns('sku')}</TableHead>
              <TableHead>{columns('qty')}</TableHead>
              <TableHead>{columns('unitCost')}</TableHead>
              <TableHead className="text-right">
                {columns('lineTotal')}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {receipt.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="font-medium">
                  {item.productName}
                </TableCell>
                <TableCell>{item.sku}</TableCell>
                <TableCell>{item.qty}</TableCell>
                <TableCell>{formatMoney(item.unitCost, currency)}</TableCell>
                <TableCell className="text-right">
                  {formatMoney(item.lineTotal, currency)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={4} className="font-medium">
                {form('total')}
              </TableCell>
              <TableCell className="text-right font-medium">
                {formatMoney(receipt.totalCost, currency)}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </section>
    </div>
  );
}
