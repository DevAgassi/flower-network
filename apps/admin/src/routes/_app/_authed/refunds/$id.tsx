import { type FormEvent, useState } from 'react';
import {
  Link,
  createFileRoute,
  notFound,
  useRouter,
} from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { OrderLink } from '#/components/order-link';
import { RefundError } from '#/components/refund-error';
import { RefundStateBadge } from '#/components/refund-state-badge';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select';
import { Textarea } from '#/components/ui/textarea';
import { useCurrency } from '#/documents/currency';
import { signed } from '#/documents/money';
import { canAccessLocation } from '#/locations/accessible';
import { MAX_REFUND_NOTE } from '#/refunds/form';
import type { Failure } from '#/server/failure';
import { listLocations } from '#/server/locations.functions';
import { getRefund, resolveRefund } from '#/server/refunds.functions';

export const Route = createFileRoute('/_app/_authed/refunds/$id')({
  loader: async ({ params }) => {
    // Archived locations too: a refund may name one.
    const [refund, locations] = await Promise.all([
      getRefund({ data: { id: params.id } }),
      listLocations({ data: { includeArchived: true } }),
    ]);
    if (!refund) throw notFound();
    return { refund, locations };
  },
  component: RefundDetail,
});

function RefundDetail() {
  const { refund, locations } = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('refunds.detail');
  const columns = useTranslations('refunds.columns');
  const reasons = useTranslations('refunds.reasons');
  const methods = useTranslations('refunds.methods');
  const common = useTranslations('common');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const dateTime = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });
  const locationName =
    locations.find((location) => location.id === refund.locationId)?.name ??
    refund.locationId.slice(0, 8);
  const cashRounding = BigInt(refund.cashRounding);
  // A completed counter cash refund: the cashier takes this amount from the drawer.
  const payOut =
    refund.paymentMethod === 'pos_cash' && refund.state === 'completed'
      ? BigInt(refund.amount) + cashRounding
      : null;
  const canResolve =
    refund.state === 'pending' &&
    me.permissions.includes('payments:refund') &&
    canAccessLocation(me.locations, refund.locationId);

  const returnLink = refund.returnId ? (
    <Link
      to="/returns/$id"
      params={{ id: refund.returnId }}
      className="underline underline-offset-4"
    >
      {refund.returnNumber ?? refund.returnId.slice(0, 8)}
    </Link>
  ) : (
    '—'
  );

  const fields: [string, React.ReactNode][] = [
    [columns('order'), <OrderLink key="order" number={refund.orderNumber} />],
    [t('location'), locationName],
    [columns('amount'), formatMoney(refund.amount, currency)],
    [columns('reason'), reasons(refund.reason)],
    [
      columns('method'),
      refund.paymentMethod === 'online_card'
        ? `${methods(refund.paymentMethod)} (${refund.provider})`
        : methods(refund.paymentMethod),
    ],
    [t('return'), returnLink],
    [t('note'), refund.note ?? '—'],
    [t('failureReason'), refund.failureReason ?? '—'],
    [t('resolutionNote'), refund.resolutionNote ?? '—'],
    [t('createdBy'), refund.createdBy.name],
    [columns('createdAt'), dateTime(refund.createdAt)],
    [t('resolvedBy'), refund.resolvedBy?.name ?? '—'],
    [t('settledAt'), refund.settledAt ? dateTime(refund.settledAt) : '—'],
  ];

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/refunds">{common('back')}</Link>
        </Button>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">{refund.number}</h1>
          <RefundStateBadge state={refund.state} />
        </div>
        {me.permissions.includes('fiscal:read') && (
          <Link
            to="/fiscal"
            search={{ orderId: refund.orderId }}
            className="text-sm underline underline-offset-4"
          >
            {t('receipts')}
          </Link>
        )}
      </div>
      <dl className="grid max-w-3xl gap-x-6 gap-y-3 sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="whitespace-pre-line">{value}</dd>
          </div>
        ))}
      </dl>
      {payOut !== null && (
        <Alert role="status" data-testid="refund-pay-out">
          <AlertDescription>
            {t('payOut', { amount: formatMoney(payOut, currency) })}
            {cashRounding !== 0n &&
              ` ${t('payOutRounding', {
                amount: signed(cashRounding, (amount) =>
                  formatMoney(amount, currency),
                ),
              })}`}
          </AlertDescription>
        </Alert>
      )}
      {refund.state === 'pending' && (
        <Alert>
          <AlertDescription>{t('pendingHint')}</AlertDescription>
        </Alert>
      )}
      {canResolve && <ResolveForm id={refund.id} />}
    </div>
  );
}

function ResolveForm({ id }: { id: string }) {
  const t = useTranslations('refunds.resolve');
  const router = useRouter();
  const resolve = useServerFn(resolveRefund);
  const [outcome, setOutcome] = useState<'completed' | 'failed'>('completed');
  const [note, setNote] = useState('');
  const [providerRef, setProviderRef] = useState('');
  const [noteMissing, setNoteMissing] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = note.trim();
    if (text === '') return setNoteMissing(true);
    setNoteMissing(false);
    setPending(true);
    setFailure(null);
    try {
      const reference = providerRef.trim();
      const result = await resolve({
        data: {
          id,
          outcome,
          note: text,
          ...(reference !== '' ? { providerRef: reference } : {}),
        },
      });
      if (result.ok) {
        await router.invalidate();
      } else {
        setFailure(result);
        // Someone resolved it meanwhile: show the stored state.
        if (result.error === 'refundNotPending') await router.invalidate();
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="flex max-w-xl flex-col gap-4"
      aria-labelledby="resolve-title"
    >
      <h2 id="resolve-title" className="text-lg font-medium">
        {t('title')}
      </h2>
      <p className="text-muted-foreground text-sm">{t('hint')}</p>
      <RefundError failure={failure} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="resolve-outcome">{t('outcome')}</Label>
        <Select
          value={outcome}
          onValueChange={(value) => setOutcome(value as 'completed' | 'failed')}
        >
          <SelectTrigger id="resolve-outcome">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="completed">{t('outcomes.completed')}</SelectItem>
            <SelectItem value="failed">{t('outcomes.failed')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="resolve-note">{t('note')}</Label>
        <Textarea
          id="resolve-note"
          rows={3}
          maxLength={MAX_REFUND_NOTE}
          aria-invalid={noteMissing}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        {noteMissing && (
          <p role="alert" className="text-destructive text-sm">
            {t('noteMissing')}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="resolve-ref">{t('providerRef')}</Label>
        <Input
          id="resolve-ref"
          maxLength={200}
          value={providerRef}
          onChange={(event) => setProviderRef(event.target.value)}
        />
      </div>
      <div>
        <Button type="submit" disabled={pending}>
          {t('submit')}
        </Button>
      </div>
    </form>
  );
}
