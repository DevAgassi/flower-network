import { useState } from 'react';
import {
  Link,
  createFileRoute,
  isRedirect,
  notFound,
  useRouter,
} from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQueryClient } from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { OrderHistory } from '#/components/order-history';
import { OrderView } from '#/components/order-view';
import { RefundStateBadge } from '#/components/refund-state-badge';
import { ReturnStateBadge } from '#/components/return-state-badge';
import { Alert, AlertDescription } from '#/components/ui/alert';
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
import { canAccessLocation } from '#/locations/accessible';
import {
  isCancellable,
  isRefundable,
  isReturnable,
  nextStep,
  owesMoney,
  type OrderEvent,
} from '#/orders/actions';
import { listLocations } from '#/server/locations.functions';
import {
  type MoveResult,
  type OrderDetails,
  cancelOrder,
  getOrderDetails,
  transitionOrder,
} from '#/server/orders.functions';

const ORDER_NUMBER = /^R[0-9]{9}$/;

export const Route = createFileRoute('/_app/_authed/orders/$number')({
  loader: async ({ params }) => {
    // A mistyped address is a missing page, not a refused request.
    if (!ORDER_NUMBER.test(params.number)) throw notFound();
    const [details, locations] = await Promise.all([
      getOrderDetails({ data: { number: params.number } }),
      // Archived stores too: old orders still name them.
      listLocations({ data: { includeArchived: true } }),
    ]);
    if (!details) throw notFound();
    return { details, locations };
  },
  component: OrderScreen,
});

/** Another order is another screen: no message or open dialog of the previous one. */
function OrderScreen() {
  const { number } = Route.useParams();
  return <OrderDetail key={number} />;
}

/** The refusal of the last step; `failed` is an answer that never came. */
type Problem = Exclude<MoveResult, { ok: true }>['error'] | 'failed';

function OrderDetail() {
  const { details, locations } = Route.useLoaderData();
  const { order, history, payments, refunds, returns } = details;
  const { me } = Route.useRouteContext();
  const t = useTranslations('orders');
  const common = useTranslations('common');
  const router = useRouter();
  const queryClient = useQueryClient();
  const transition = useServerFn(transitionOrder);
  const cancel = useServerFn(cancelOrder);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const mayAct = canAccessLocation(me.locations, order.locationId);
  const can = (permission: (typeof me.permissions)[number]) =>
    mayAct && me.permissions.includes(permission);
  const step = can('orders:fulfil') ? nextStep(order) : null;
  const canCancel = can('orders:cancel') && isCancellable(order.state);
  const canReturn = can('orders:return') && isReturnable(order.state);
  const canRefund = can('payments:refund') && isRefundable(payments);
  const storeName =
    locations.find((location) => location.id === order.locationId)?.name ??
    order.locationId.slice(0, 8);

  /** Sends a step and shows the order as it is now, also after a refusal. */
  async function run(call: () => Promise<MoveResult>) {
    setPending(true);
    setProblem(null);
    try {
      const result = await call();
      if (!result.ok) setProblem(result.error);
    } catch (caught) {
      if (isRedirect(caught)) throw caught;
      setProblem('failed');
    } finally {
      setCancelling(false);
      // The lists that show this order.
      for (const key of ['orders', 'customer-orders', 'refund-due-orders']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      await router.invalidate();
      setPending(false);
    }
  }

  const move = (event: OrderEvent) =>
    run(() => transition({ data: { number: order.number, event } }));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/orders">{common('back')}</Link>
        </Button>
        <h1 className="text-2xl font-semibold">
          {t('detail.title', { number: order.number })}
        </h1>
      </div>
      {problem && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            <ProblemText problem={problem} />
          </AlertDescription>
        </Alert>
      )}
      {owesMoney(order) && (
        <Alert>
          <AlertDescription>{t('detail.owesMoney')}</AlertDescription>
        </Alert>
      )}
      {step?.hint && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-muted-foreground">{t(`hints.${step.hint}`)}</p>
          {step.hint === 'payAtCounter' && can('pos:sell') && (
            <Button asChild variant="outline">
              <Link
                to="/pos"
                search={{ store: order.locationId, tab: 'pickups' }}
              >
                {t('detail.openCounter')}
              </Link>
            </Button>
          )}
        </div>
      )}
      {(step?.event || canCancel || canReturn || canRefund) && (
        <div className="flex flex-wrap items-center gap-2">
          {step?.event && (
            <Button disabled={pending} onClick={() => void move(step.event)}>
              {pending ? t('detail.working') : t(`actions.${step.event}`)}
            </Button>
          )}
          {canReturn && (
            <Button asChild variant="outline">
              <Link to="/returns/new" search={{ orderNumber: order.number }}>
                {t('detail.newReturn')}
              </Link>
            </Button>
          )}
          {canRefund && (
            <Button asChild variant="outline">
              <Link to="/refunds/new" search={{ order: order.number }}>
                {t('detail.newRefund')}
              </Link>
            </Button>
          )}
          {canCancel && (
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() => setCancelling(true)}
            >
              {t('detail.cancel')}
            </Button>
          )}
        </div>
      )}
      <OrderView
        order={order}
        storeName={storeName}
        canReadCustomers={me.permissions.includes('customers:read')}
      />
      <Money payments={payments} refunds={refunds} />
      {returns.length > 0 && <Returns returns={returns} />}
      <section aria-labelledby="order-history" className="flex flex-col gap-3">
        <h2 id="order-history" className="text-lg font-medium">
          {t('history.title')}
        </h2>
        <OrderHistory changes={history} />
      </section>
      <ConfirmDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={t('detail.cancelTitle', { number: order.number })}
        description={
          BigInt(order.paymentTotal) > BigInt(order.refundTotal)
            ? t('detail.cancelPaidDescription')
            : t('detail.cancelDescription')
        }
        confirmLabel={t('detail.cancel')}
        pending={pending}
        onConfirm={() =>
          void run(() => cancel({ data: { number: order.number } }))
        }
      />
    </div>
  );
}

function ProblemText({ problem }: { problem: Problem }) {
  const t = useTranslations('orders.errors');
  const errors = useTranslations('errors');
  switch (problem) {
    case 'stale':
    case 'paymentRequired':
    case 'insufficientStock':
    case 'failed':
      return t(problem);
    default:
      return errors(problem);
  }
}

/** Payments of the order and what went back. */
function Money({
  payments,
  refunds,
}: Pick<OrderDetails, 'payments' | 'refunds'>) {
  const t = useTranslations('orders.money');
  const methods = useTranslations('refunds.methods');
  const reasons = useTranslations('refunds.reasons');
  const paymentStates = useTranslations('orders.paymentRecordStates');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();

  return (
    <>
      <section aria-labelledby="order-payments" className="flex flex-col gap-3">
        <h2 id="order-payments" className="text-lg font-medium">
          {t('payments')}
        </h2>
        {payments.length === 0 ? (
          <p className="text-muted-foreground">{t('noPayments')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('method')}</TableHead>
                <TableHead>{t('state')}</TableHead>
                <TableHead className="text-right">{t('amount')}</TableHead>
                <TableHead className="text-right">{t('refunded')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {payments.map((payment) => (
                <TableRow key={payment.id}>
                  <TableCell>
                    {methods(payment.method)}
                    {payment.method === 'online_card'
                      ? ` (${payment.provider})`
                      : ''}
                  </TableCell>
                  <TableCell>{paymentStates(payment.state)}</TableCell>
                  <TableCell className="text-right">
                    {formatMoney(payment.amount, currency)}
                  </TableCell>
                  <TableCell className="text-right">
                    {payment.refunded === '0'
                      ? '—'
                      : formatMoney(payment.refunded, currency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
      {refunds.length > 0 && (
        <section
          aria-labelledby="order-refunds"
          className="flex flex-col gap-3"
        >
          <h2 id="order-refunds" className="text-lg font-medium">
            {t('refunds')}
          </h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('number')}</TableHead>
                <TableHead>{t('createdAt')}</TableHead>
                <TableHead>{t('reason')}</TableHead>
                <TableHead>{t('state')}</TableHead>
                <TableHead className="text-right">{t('amount')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {refunds.map((refund) => (
                <TableRow key={refund.id}>
                  <TableCell className="font-medium">
                    <Link
                      to="/refunds/$id"
                      params={{ id: refund.id }}
                      className="underline-offset-4 hover:underline"
                    >
                      {refund.number}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {format.dateTime(new Date(refund.createdAt), {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </TableCell>
                  <TableCell>{reasons(refund.reason)}</TableCell>
                  <TableCell>
                    <RefundStateBadge state={refund.state} />
                  </TableCell>
                  <TableCell className="text-right">
                    {formatMoney(refund.amount, currency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}
    </>
  );
}

function Returns({ returns }: Pick<OrderDetails, 'returns'>) {
  const t = useTranslations('orders.returns');
  const reasons = useTranslations('returns.reasons');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  return (
    <section aria-labelledby="order-returns" className="flex flex-col gap-3">
      <h2 id="order-returns" className="text-lg font-medium">
        {t('title')}
      </h2>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('number')}</TableHead>
            <TableHead>{t('reason')}</TableHead>
            <TableHead>{t('state')}</TableHead>
            <TableHead className="text-right">{t('refundDue')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {returns.map((ret) => (
            <TableRow key={ret.id}>
              <TableCell className="font-medium">
                <Link
                  to="/returns/$id"
                  params={{ id: ret.id }}
                  className="underline-offset-4 hover:underline"
                >
                  {ret.number}
                </Link>
              </TableCell>
              <TableCell>{reasons(ret.reason)}</TableCell>
              <TableCell>
                <ReturnStateBadge state={ret.state} />
              </TableCell>
              <TableCell className="text-right">
                {ret.refundDue === '0'
                  ? '—'
                  : formatMoney(ret.refundDue, currency)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
