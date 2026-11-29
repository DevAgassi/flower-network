import { Link } from '@tanstack/react-router';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { AssemblyComponents } from '#/components/assembly-components';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { useCurrency } from '#/documents/currency';
import type { Assembly } from '#/server/assemblies.functions';

interface AssemblyViewProps {
  assembly: Assembly;
  locationName: string;
  /** The user holds `inventory:costs`: unit costs, costs and the total are shown. */
  showCosts: boolean;
}

/**
 * Read-only assembly. Posted: per kit the bouquets, unit cost and cost, and
 * per component what was consumed with its batch shares. Cancelled: the kits
 * and the components preview of the current recipe, like a draft.
 */
export function AssemblyView({
  assembly,
  locationName,
  showCosts,
}: AssemblyViewProps) {
  const t = useTranslations('assemblies.view');
  const form = useTranslations('assemblies.form');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const money = (amount: string | null) =>
    amount === null ? '—' : formatMoney(amount, currency);
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });
  const date = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium' });

  const dated = (label: string, iso: string | null): [string, string][] =>
    iso ? [[label, dateTime(iso)]] : [];
  const fields: [string, string][] = [
    [form('location'), locationName],
    [t('createdAt'), dateTime(assembly.createdAt)],
    ...dated(t('postedAt'), assembly.postedAt),
    ...dated(t('cancelledAt'), assembly.cancelledAt),
    [form('note'), assembly.note ?? '—'],
  ];
  const posted = assembly.status === 'posted';

  return (
    <div className="flex flex-col gap-6">
      <dl className="grid max-w-3xl gap-x-6 gap-y-3 sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="whitespace-pre-line">{value}</dd>
          </div>
        ))}
        {showCosts && assembly.totalCost !== null && (
          <div>
            <dt className="text-muted-foreground text-sm">{t('total')}</dt>
            <dd className="font-medium">{money(assembly.totalCost)}</dd>
          </div>
        )}
      </dl>
      {posted ? (
        assembly.items.map((item) => (
          <section
            key={item.id}
            aria-label={`${item.productName} (${item.sku})`}
            className="flex flex-col gap-3"
          >
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-medium">
                {item.productName} · {item.sku}
              </h2>
              <p className="text-sm">
                {t('bouquets')}: {item.qty}
                {showCosts &&
                  ` · ${t('unitCost')}: ${money(item.unitCost)} · ${t('cost')}: ${money(item.cost)}`}
              </p>
              {item.batchId && (
                <Link
                  to="/stock"
                  search={{
                    locationId: assembly.locationId,
                    tab: 'batches',
                    variantId: item.variantId,
                  }}
                  className="text-sm underline-offset-4 hover:underline"
                >
                  {t('producedBatch')}
                </Link>
              )}
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('columns.component')}</TableHead>
                  <TableHead>{t('columns.sku')}</TableHead>
                  <TableHead className="text-right">
                    {t('columns.perBouquet')}
                  </TableHead>
                  <TableHead className="text-right">
                    {t('columns.consumed')}
                  </TableHead>
                  <TableHead>{t('columns.takenFrom')}</TableHead>
                  {showCosts && (
                    <TableHead className="text-right">
                      {t('columns.cost')}
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {item.components.map((component) => (
                  <TableRow key={component.variantId}>
                    <TableCell className="font-medium">
                      {component.productName}
                    </TableCell>
                    <TableCell>{component.sku}</TableCell>
                    <TableCell className="text-right">
                      {component.qtyPerKit}
                    </TableCell>
                    <TableCell className="text-right">
                      {component.qty}
                    </TableCell>
                    <TableCell>
                      <ul className="flex flex-col gap-1 text-sm">
                        {component.batches.map((share) => (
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
                    {showCosts && (
                      <TableCell className="text-right">
                        {money(component.cost)}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        ))
      ) : (
        <>
          <section aria-labelledby="assembly-view-kits">
            <h2 id="assembly-view-kits" className="mb-3 text-lg font-medium">
              {form('lines')}
            </h2>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{form('columns.kit')}</TableHead>
                  <TableHead>{form('columns.sku')}</TableHead>
                  <TableHead className="text-right">
                    {form('columns.bouquets')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {assembly.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-medium">
                      {item.productName}
                    </TableCell>
                    <TableCell>{item.sku}</TableCell>
                    <TableCell className="text-right">{item.qty}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
          <AssemblyComponents items={assembly.items} dirty={false} />
        </>
      )}
    </div>
  );
}
