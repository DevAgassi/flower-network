import { type FormEvent, useRef, useState } from 'react';
import {
  Link,
  createFileRoute,
  isRedirect,
  useNavigate,
  useRouter,
} from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQuery } from '@tanstack/react-query';
import { currencyFractionDigits } from '@flower/i18n';
import { useFormatMoney } from '@flower/i18n/react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';
import { RefundError } from '#/components/refund-error';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { Textarea } from '#/components/ui/textarea';
import { useCurrency } from '#/documents/currency';
import { requirePermission } from '#/lib/require-permission';
import {
  type AmountProblem,
  MAX_REFUND_NOTE,
  type RefundReason,
  type ReturnOption,
  allowedReasons,
  amountLimit,
  amountText,
  limitFor,
  noteRequired,
  parseRefundAmount,
  pickPayment,
  pickReason,
  pickReturn,
  returnLeft,
  returnRequired,
} from '#/refunds/form';
import type { Failure } from '#/server/failure';
import { listReturns } from '#/server/returns.functions';
import {
  type OrderRefunds,
  createRefund,
  getOrderRefunds,
} from '#/server/refunds.functions';

const ORDER_NUMBER = /^R[0-9]{9}$/;

export const Route = createFileRoute('/_app/_authed/refunds/new')({
  validateSearch: z.object({
    order: z.string().regex(ORDER_NUMBER).optional().catch(undefined),
    return: z.uuid().optional().catch(undefined),
  }),
  beforeLoad: ({ context }) => requirePermission(context, 'payments:refund'),
  component: NewRefund,
});

function NewRefund() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('refunds.create');
  const common = useTranslations('common');
  const lookup = useServerFn(getOrderRefunds);
  const receivedReturns = useServerFn(listReturns);
  const [number, setNumber] = useState(search.order ?? '');
  const [invalid, setInvalid] = useState(false);

  const order = useQuery({
    queryKey: ['order-refunds', search.order],
    enabled: Boolean(search.order),
    queryFn: () => lookup({ data: { number: search.order as string } }),
  });
  const returns = useQuery({
    queryKey: ['received-returns', search.order],
    enabled: Boolean(search.order),
    queryFn: () =>
      receivedReturns({
        data: {
          orderNumber: search.order as string,
          state: 'received',
          limit: 200,
        },
      }),
  });

  function find(event: FormEvent) {
    event.preventDefault();
    const value = number.trim().toUpperCase();
    if (!ORDER_NUMBER.test(value)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    void navigate({ search: { order: value } });
  }

  const loading =
    Boolean(search.order) && (order.isPending || returns.isPending);
  const failed = order.isError || returns.isError;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/refunds">{common('back')}</Link>
        </Button>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      <form onSubmit={find} className="flex max-w-md items-end gap-2">
        <div className="flex flex-1 flex-col gap-2">
          <Label htmlFor="refund-order-number">{t('orderNumber')}</Label>
          <Input
            id="refund-order-number"
            placeholder={t('orderNumberPlaceholder')}
            aria-invalid={invalid}
            value={number}
            onChange={(event) => setNumber(event.target.value)}
          />
        </div>
        <Button type="submit" disabled={loading}>
          {t('find')}
        </Button>
      </form>
      {invalid && (
        <p role="alert" className="text-destructive text-sm">
          {t('invalid')}
        </p>
      )}
      {failed && (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button
            variant="outline"
            onClick={() => {
              void order.refetch();
              void returns.refetch();
            }}
          >
            {common('retry')}
          </Button>
        </div>
      )}
      {search.order && order.data === null && (
        <p role="alert" className="text-destructive text-sm">
          {t('unknown')}
        </p>
      )}
      {search.order && order.data && returns.data && (
        <RefundForm
          // A fresh form (and a fresh idempotency key) for every order.
          key={search.order}
          orderNumber={search.order}
          data={order.data}
          returns={returns.data.items}
          wantedReturn={search.return}
        />
      )}
    </div>
  );
}

interface RefundFormProps {
  orderNumber: string;
  data: OrderRefunds;
  returns: ReturnOption[];
  wantedReturn: string | undefined;
}

function RefundForm({
  orderNumber,
  data,
  returns,
  wantedReturn,
}: RefundFormProps) {
  const t = useTranslations('refunds.create');
  const methods = useTranslations('refunds.methods');
  const reasons = useTranslations('refunds.reasons');
  const amountMessages = useTranslations('refunds.amountProblems');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const digits = currencyFractionDigits(currency);
  const router = useRouter();
  const create = useServerFn(createRefund);
  const money = (amount: string) => formatMoney(amount, currency);

  const refundable = data.payments.filter((p) => BigInt(p.refundable) > 0n);
  const initialPayment = pickPayment(data.payments);
  const initialReason = initialPayment
    ? pickReason(initialPayment, Boolean(wantedReturn))
    : null;

  const [paymentId, setPaymentId] = useState(initialPayment?.id ?? '');
  const [reason, setReason] = useState<RefundReason | null>(initialReason);
  const initialReturn = pickReturn(returns, wantedReturn);
  const [amount, setAmount] = useState(
    initialPayment
      ? amountText(initialPayment, initialReason, digits, initialReturn)
      : '',
  );
  const [returnId, setReturnId] = useState(initialReturn?.id ?? '');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<'amount' | 'return' | 'note' | null>(
    null,
  );
  const [amountProblem, setAmountProblem] = useState<AmountProblem | null>(
    null,
  );
  const [failure, setFailure] = useState<Failure | null>(null);
  const [lost, setLost] = useState(false);
  const [pending, setPending] = useState(false);
  // One key per opened form: it survives resubmits after an error (a lost
  // answer, a double click), so the money never goes back twice. A new one
  // only after a success (the page is left) or a full reload.
  const key = useRef(crypto.randomUUID());
  const inFlight = useRef(false);

  const payment = data.payments.find((p) => p.id === paymentId) ?? null;
  const chosenReturn = returns.find((ret) => ret.id === returnId) ?? null;
  const limit =
    payment && reason ? amountLimit(payment, reason, chosenReturn) : null;

  function choosePayment(id: string) {
    setPaymentId(id);
    const next = data.payments.find((p) => p.id === id);
    if (!next) return;
    const nextReason =
      reason && limitFor(next, reason) !== null
        ? reason
        : pickReason(next, Boolean(wantedReturn));
    setReason(nextReason);
    setAmount(amountText(next, nextReason, digits, chosenReturn));
  }

  function chooseReason(value: RefundReason) {
    setReason(value);
    if (payment) setAmount(amountText(payment, value, digits, chosenReturn));
  }

  function chooseReturn(id: string) {
    setReturnId(id);
    if (payment && reason === 'return') {
      const next = returns.find((ret) => ret.id === id) ?? null;
      setAmount(amountText(payment, reason, digits, next));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || !payment || !reason) return;
    const parsed = parseRefundAmount(amount, currency, limit);
    if (!parsed.ok) {
      setProblem('amount');
      setAmountProblem(parsed.problem);
      return;
    }
    if (returnRequired(reason) && returnId === '') return setProblem('return');
    const text = note.trim();
    if (noteRequired(reason) && text === '') return setProblem('note');
    if (text.length > MAX_REFUND_NOTE) return setProblem('note');
    setProblem(null);
    setAmountProblem(null);
    inFlight.current = true;
    setPending(true);
    setFailure(null);
    setLost(false);
    try {
      const result = await create({
        data: {
          orderNumber,
          idempotencyKey: key.current,
          paymentId: payment.id,
          amount: parsed.amount.toString(),
          reason,
          ...(returnRequired(reason) ? { returnId } : {}),
          ...(text !== '' ? { note: text } : {}),
        },
      });
      if (result.ok) {
        await router.invalidate();
        await router.navigate({
          to: '/refunds/$id',
          params: { id: result.refund.id },
        });
      } else {
        setFailure(result);
        // The only way out of a key taken by another request.
        if (result.error === 'refundKeyReused') {
          key.current = crypto.randomUUID();
        }
      }
    } catch (caught) {
      if (isRedirect(caught)) throw caught;
      // The answer was lost: the key stays, so a retry cannot refund twice.
      setLost(true);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  if (data.payments.length === 0) {
    return <p className="text-muted-foreground">{t('noPayments')}</p>;
  }

  const allowed = payment ? allowedReasons(payment) : [];

  return (
    <div className="flex flex-col gap-4">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('payments.method')}</TableHead>
            <TableHead>{t('payments.provider')}</TableHead>
            <TableHead className="text-right">{t('payments.amount')}</TableHead>
            <TableHead className="text-right">
              {t('payments.refunded')}
            </TableHead>
            <TableHead className="text-right">
              {t('payments.refundable')}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.payments.map((p) => (
            <TableRow key={p.id}>
              <TableCell>{methods(p.method)}</TableCell>
              <TableCell>{p.provider}</TableCell>
              <TableCell className="text-right">{money(p.amount)}</TableCell>
              <TableCell className="text-right">{money(p.refunded)}</TableCell>
              <TableCell className="text-right">
                {money(p.refundable)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {refundable.length === 0 || !payment ? (
        <p className="text-muted-foreground">{t('nothingToRefund')}</p>
      ) : (
        <form
          onSubmit={(event) => void submit(event)}
          className="flex max-w-xl flex-col gap-4"
        >
          <RefundError failure={failure} />
          {lost && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{t('lost')}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor="refund-payment">{t('payment')}</Label>
            <Select value={paymentId} onValueChange={choosePayment}>
              <SelectTrigger id="refund-payment">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {refundable.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {t('paymentOption', {
                      method: methods(p.method),
                      provider: p.provider,
                      refundable: money(p.refundable),
                    })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-sm">
              {payment.method === 'pos_cash'
                ? `${t('hints.pos_cash')} ${t('hints.pos_cash_rounding')}`
                : payment.method === 'pos_card'
                  ? t('hints.pos_card')
                  : t('hints.online_card', { provider: payment.provider })}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="refund-reason">{t('reason')}</Label>
            {allowed.length === 0 ? (
              <p
                id="refund-reason"
                role="alert"
                className="text-destructive text-sm"
              >
                {t('noReason')}
              </p>
            ) : (
              <Select
                value={reason ?? undefined}
                onValueChange={(value) => chooseReason(value as RefundReason)}
              >
                <SelectTrigger id="refund-reason">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {allowed.map((value) => (
                    <SelectItem key={value} value={value}>
                      {reasons(value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          {returnRequired(reason) && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="refund-return">{t('return')}</Label>
              {returns.length === 0 ? (
                <p className="text-destructive text-sm">{t('noReturns')}</p>
              ) : (
                <Select value={returnId} onValueChange={chooseReturn}>
                  <SelectTrigger
                    id="refund-return"
                    aria-invalid={problem === 'return'}
                  >
                    <SelectValue placeholder={t('returnPlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {returns.map((ret) => (
                      <SelectItem
                        key={ret.id}
                        value={ret.id}
                        disabled={returnLeft(ret) === 0n}
                      >
                        {t('returnOption', {
                          number: ret.number,
                          left: money(returnLeft(ret).toString()),
                        })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {problem === 'return' && (
                <p role="alert" className="text-destructive text-sm">
                  {t('problems.return')}
                </p>
              )}
            </div>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor="refund-amount">{t('amount')}</Label>
            <Input
              id="refund-amount"
              inputMode="decimal"
              aria-invalid={problem === 'amount'}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
            {limit !== null && (
              <p className="text-muted-foreground text-sm">
                {t('atMost', { amount: money(limit.toString()) })}
              </p>
            )}
            {problem === 'amount' && amountProblem && (
              <p role="alert" className="text-destructive text-sm">
                {amountMessages(amountProblem)}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="refund-note">
              {noteRequired(reason) ? t('noteRequired') : t('note')}
            </Label>
            <Textarea
              id="refund-note"
              rows={3}
              maxLength={MAX_REFUND_NOTE}
              aria-invalid={problem === 'note'}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            {problem === 'note' && (
              <p role="alert" className="text-destructive text-sm">
                {t('problems.note')}
              </p>
            )}
          </div>
          <div>
            <Button type="submit" disabled={pending || !reason}>
              {pending ? t('sending') : t('submit')}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
