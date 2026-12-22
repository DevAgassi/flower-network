import { Link, createFileRoute, notFound } from '@tanstack/react-router';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { FiscalStateBadge } from '#/components/fiscal-state-badge';
import { OrderLink } from '#/components/order-link';
import { Button } from '#/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { useCurrency } from '#/documents/currency';
import { getFiscalDocument } from '#/server/fiscal.functions';
import { listLocations } from '#/server/locations.functions';

export const Route = createFileRoute('/_app/_authed/fiscal/$id')({
  loader: async ({ params }) => {
    // Archived locations too: a document may name one.
    const [document, locations] = await Promise.all([
      getFiscalDocument({ data: { id: params.id } }),
      listLocations({ data: { includeArchived: true } }),
    ]);
    if (!document) throw notFound();
    return { document, locations };
  },
  component: FiscalDetail,
});

function FiscalDetail() {
  const { document, locations } = Route.useLoaderData();
  const t = useTranslations('fiscal.detail');
  const columns = useTranslations('fiscal.columns');
  const kinds = useTranslations('fiscal.kinds');
  const methods = useTranslations('fiscal.methods');
  const registers = useTranslations('fiscal.registers');
  const common = useTranslations('common');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const money = (amount: bigint | string) => formatMoney(amount, currency);
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });
  const locationName =
    document.locationId === null
      ? '—'
      : (locations.find((location) => location.id === document.locationId)
          ?.name ?? document.locationId.slice(0, 8));

  const fields: [string, React.ReactNode][] = [
    [columns('kind'), kinds(document.kind)],
    [columns('register'), registers(document.register)],
    [columns('store'), locationName],
    [
      columns('order'),
      document.orderNumber ? (
        <OrderLink key="order" number={document.orderNumber} />
      ) : (
        '—'
      ),
    ],
    [columns('method'), document.method ? methods(document.method) : '—'],
    [
      columns('amount'),
      document.amount === null ? '—' : money(document.amount),
    ],
    [
      t('openingCash'),
      document.openingCash === null ? '—' : money(document.openingCash),
    ],
    [t('provider'), document.provider],
    [columns('fiscalNumber'), document.fiscalNumber ?? '—'],
    [t('providerRef'), document.providerRef ?? '—'],
    ...(document.paymentProvider
      ? ([[t('paymentProvider'), document.paymentProvider]] as [
          string,
          React.ReactNode,
        ][])
      : []),
    ...(document.paymentRef
      ? ([[t('paymentRef'), document.paymentRef]] as [
          string,
          React.ReactNode,
        ][])
      : []),
    [
      t('receipt'),
      document.receiptUrl ? (
        <a
          key="receipt"
          href={document.receiptUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-4"
        >
          {t('openReceipt')}
        </a>
      ) : (
        '—'
      ),
    ],
    document.register === 'online'
      ? [
          t('onlineShift'),
          document.onlineShiftId ? (
            <Link
              key="online-shift"
              to="/fiscal"
              search={{ onlineShiftId: document.onlineShiftId }}
              className="underline underline-offset-4"
            >
              {t('openOnlineShift')}
            </Link>
          ) : (
            '—'
          ),
        ]
      : [
          t('cashShift'),
          document.cashShiftId ? (
            <Link
              key="shift"
              to="/pos/shifts/$id"
              params={{ id: document.cashShiftId }}
              className="underline underline-offset-4"
            >
              {t('openShift')}
            </Link>
          ) : (
            '—'
          ),
        ],
    [
      t('relatedDocument'),
      document.relatedDocumentId ? (
        <Link
          key="related"
          to="/fiscal/$id"
          params={{ id: document.relatedDocumentId }}
          className="underline underline-offset-4"
        >
          {t('openSale')}
        </Link>
      ) : (
        '—'
      ),
    ],
    [t('user'), document.user?.name ?? '—'],
    [t('seq'), document.seq],
    [t('attempts'), String(document.attempts)],
    [t('lastError'), document.lastError ?? '—'],
    [
      t('nextAttemptAt'),
      document.state === 'pending' ? dateTime(document.nextAttemptAt) : '—',
    ],
    [columns('time'), dateTime(document.createdAt)],
    [
      t('registeredAt'),
      document.registeredAt ? dateTime(document.registeredAt) : '—',
    ],
  ];

  const hasLines = document.kind === 'sale' || document.kind === 'return';

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/fiscal">{common('back')}</Link>
        </Button>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">{kinds(document.kind)}</h1>
          <FiscalStateBadge state={document.state} />
        </div>
      </div>
      <dl className="grid max-w-3xl gap-x-6 gap-y-3 sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="whitespace-pre-line">{value}</dd>
          </div>
        ))}
      </dl>
      {hasLines && (
        <section className="flex flex-col gap-2" aria-labelledby="fiscal-lines">
          <h2 id="fiscal-lines" className="text-lg font-medium">
            {t('lines')}
          </h2>
          {document.lines.length === 0 ? (
            <p className="text-muted-foreground">{t('noLines')}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('lineColumns.name')}</TableHead>
                  <TableHead>{t('lineColumns.sku')}</TableHead>
                  <TableHead>{t('lineColumns.quantity')}</TableHead>
                  <TableHead>{t('lineColumns.amount')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {document.lines.map((line, index) => (
                  <TableRow key={index}>
                    <TableCell>
                      {line.kind === 'shipping' ? t('delivery') : line.name}
                    </TableCell>
                    <TableCell>{line.sku ?? ''}</TableCell>
                    <TableCell>{line.quantity}</TableCell>
                    <TableCell>{money(line.amount)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </section>
      )}
    </div>
  );
}
