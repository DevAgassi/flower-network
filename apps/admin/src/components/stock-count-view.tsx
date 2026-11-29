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
import type { StockCount } from '#/server/stock-counts.functions';
import { formatSignedQty } from '#/stock/labels';

interface StockCountViewProps {
  count: StockCount;
  locationName: string;
  /** The user holds `inventory:costs`: line costs and the shortage and surplus totals are shown. */
  showCosts: boolean;
}

/** Read-only count: header and lines with expected, counted, difference, reason and cost. Totals are the API's saved values. */
export function StockCountView({
  count,
  locationName,
  showCosts,
}: StockCountViewProps) {
  const t = useTranslations('stockCounts.view');
  const form = useTranslations('stockCounts.form');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  const dated = (label: string, iso: string | null): [string, string][] =>
    iso ? [[label, dateTime(iso)]] : [];
  const fields: [string, string][] = [
    [form('location'), locationName],
    [t('createdAt'), dateTime(count.createdAt)],
    [t('countedAt'), dateTime(count.countedAt)],
    ...dated(t('postedAt'), count.postedAt),
    ...dated(t('cancelledAt'), count.cancelledAt),
    [form('note'), count.note ?? '—'],
  ];
  const { shortageCost, surplusCost } = count;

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
        aria-labelledby="count-view-lines"
        className="flex flex-col gap-3"
      >
        <h2 id="count-view-lines" className="text-lg font-medium">
          {form('lines')}
        </h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{form('columns.product')}</TableHead>
              <TableHead>{form('columns.sku')}</TableHead>
              <TableHead className="text-right">
                {form('columns.expected')}
              </TableHead>
              <TableHead className="text-right">
                {form('columns.counted')}
              </TableHead>
              <TableHead className="text-right">
                {form('columns.difference')}
              </TableHead>
              <TableHead>{form('columns.reason')}</TableHead>
              {showCosts && (
                <TableHead className="text-right">
                  {t('columns.cost')}
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {count.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="font-medium">
                  {item.productName}
                </TableCell>
                <TableCell>{item.sku}</TableCell>
                <TableCell className="text-right">{item.expectedQty}</TableCell>
                <TableCell className="text-right">{item.countedQty}</TableCell>
                <TableCell className="text-right">
                  {formatSignedQty(item.differenceQty)}
                </TableCell>
                <TableCell>{item.reason ?? '—'}</TableCell>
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
          {showCosts && shortageCost !== null && surplusCost !== null && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={6} className="font-medium">
                  {t('shortage')}
                </TableCell>
                <TableCell className="text-right font-medium">
                  {formatMoney(shortageCost, currency)}
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell colSpan={6} className="font-medium">
                  {t('surplus')}
                </TableCell>
                <TableCell className="text-right font-medium">
                  {formatMoney(surplusCost, currency)}
                </TableCell>
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </section>
    </div>
  );
}
