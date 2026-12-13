import { useEffect, useRef, useState } from 'react';
import { isRedirect } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import {
  type InfiniteData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { DocumentError } from '#/components/documents/document-error';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { useCurrency } from '#/documents/currency';
import {
  type HandoverReceipt,
  type PaymentMethod,
  classifyHandover,
  handoverPayload,
  isOverdue,
  outstandingOf,
  pickupQuery,
} from '#/pos/pickup';
import { signed } from '#/documents/money';
import { type Change, cashDueOf, changeDue } from '#/pos/ticket';
import type { Failure } from '#/server/failure';
import {
  type PickupOrder,
  type PosPickup,
  type PosPickupPage,
  getPickupOrder,
  handOverPickup,
  listPosPickups,
} from '#/server/pos-pickups.functions';

const LIST_KEY = 'pos-pickups';
const ORDER_KEY = 'pos-pickup-order';

type Notice =
  | { kind: 'totalChanged'; total: string; cashDue: string }
  | { kind: 'stale'; reason: 'notReady' | 'paymentRequired' | 'alreadyPaid' }
  | { kind: 'shiftNotOpen' }
  | { kind: 'failed' };

/**
 * The Pickups tab of the counter: ready pickup orders of the store, the order
 * card and the handover (with the payment of an unpaid order).
 */
export function PickupDesk({
  storeId,
  shiftOpen,
  cashRoundingStep,
  onShiftNotOpen,
  onHandedOver,
}: {
  storeId: string;
  /** The store has an open shift; null when the user cannot read shifts (the API decides). */
  shiftOpen: boolean | null;
  /** Cash rounding step of the open shift; null = none, or the shift is unknown (the API answers with the real cash due). */
  cashRoundingStep: number | null;
  /** The API refused a payment: the store has no open shift. */
  onShiftNotOpen: () => void;
  /** A handover went through: the shift totals changed. */
  onHandedOver: () => void;
}) {
  const t = useTranslations('pos.pickups');
  const common = useTranslations('common');
  const queryClient = useQueryClient();
  const loadList = useServerFn(listPosPickups);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<HandoverReceipt | null>(null);

  // The query follows the input after a short pause; Enter does not wait.
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim().slice(0, 100)), 300);
    return () => clearTimeout(timer);
  }, [text]);

  const list = useInfiniteQuery({
    queryKey: [LIST_KEY, storeId, q],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      loadList({
        data: {
          locationId: storeId,
          q: pickupQuery(q),
          cursor: pageParam,
        },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    staleTime: 0,
  });
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];

  function refreshList() {
    void queryClient.invalidateQueries({ queryKey: [LIST_KEY] });
  }

  function handedOver(next: HandoverReceipt) {
    // Drop the row at once: the screen must not offer a handed over order again.
    queryClient.setQueriesData<InfiniteData<PosPickupPage, string | undefined>>(
      { queryKey: [LIST_KEY] },
      (data) =>
        data && {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.filter((item) => item.number !== next.number),
          })),
        },
    );
    refreshList();
    onHandedOver();
    setReceipt(next);
  }

  if (receipt) {
    return (
      <HandoverPanel
        receipt={receipt}
        onBack={() => {
          setReceipt(null);
          setSelected(null);
        }}
      />
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section aria-labelledby="pickups-list" className="flex flex-col gap-3">
        <h2 id="pickups-list" className="text-lg font-medium">
          {t('title')}
        </h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setQ(text.trim().slice(0, 100));
          }}
        >
          <Label htmlFor="pickups-search">{t('searchLabel')}</Label>
          <Input
            id="pickups-search"
            type="search"
            autoComplete="off"
            value={text}
            maxLength={100}
            onChange={(event) => setText(event.target.value)}
          />
          <p className="text-muted-foreground text-sm">{t('searchHint')}</p>
        </form>
        {list.isError ? (
          <div className="flex items-center gap-2">
            <p className="text-destructive">{t('loadFailed')}</p>
            <Button variant="outline" onClick={() => void list.refetch()}>
              {common('retry')}
            </Button>
          </div>
        ) : list.isPending ? null : items.length === 0 ? (
          <p className="text-muted-foreground">
            {q === '' ? t('empty') : t('emptyFiltered')}
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {items.map((pickup) => (
              <li key={pickup.number}>
                <PickupRow
                  pickup={pickup}
                  active={pickup.number === selected}
                  onSelect={() => setSelected(pickup.number)}
                />
              </li>
            ))}
          </ul>
        )}
        {list.hasNextPage && (
          <Button
            variant="outline"
            className="self-start"
            disabled={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {common('showMore')}
          </Button>
        )}
      </section>

      <section aria-labelledby="pickup-card" className="flex flex-col gap-3">
        <h2 id="pickup-card" className="text-lg font-medium">
          {t('card.title')}
        </h2>
        {selected === null ? (
          <p className="text-muted-foreground">{t('card.choose')}</p>
        ) : (
          <OrderCard
            // A fresh form for every order.
            key={selected}
            number={selected}
            shiftOpen={shiftOpen}
            cashRoundingStep={cashRoundingStep}
            onShiftNotOpen={onShiftNotOpen}
            onStale={refreshList}
            onHandedOver={handedOver}
          />
        )}
      </section>
    </div>
  );
}

function PickupRow({
  pickup,
  active,
  onSelect,
}: {
  pickup: PosPickup;
  active: boolean;
  onSelect: () => void;
}) {
  const t = useTranslations('pos.pickups');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const overdue = isOverdue(pickup.pickupExpiresAt);
  const owes = BigInt(pickup.outstanding) > 0n;
  return (
    <button
      type="button"
      aria-pressed={active}
      className="hover:bg-accent flex w-full items-start justify-between gap-3 rounded-md border px-3 py-2 text-left aria-pressed:border-primary"
      onClick={onSelect}
    >
      <span className="flex flex-col">
        <span className="font-medium">{pickup.number}</span>
        <span className="text-sm">
          {[pickup.contactName, pickup.contactPhone]
            .filter((part) => part)
            .join(' · ')}
        </span>
        {pickup.recipientName !== null && (
          <span className="text-muted-foreground text-sm">
            {t('recipientLine', {
              name: pickup.recipientName,
              phone: pickup.recipientPhone ?? '',
            })}
            {pickup.isAnonymous ? ` · ${t('anonymous')}` : ''}
          </span>
        )}
      </span>
      <span className="flex flex-col items-end text-sm">
        <span className="font-medium">
          {owes
            ? t('toPay', { amount: formatMoney(pickup.outstanding, currency) })
            : t('paidOnline')}
        </span>
        {pickup.pickupExpiresAt !== null && (
          <span className={overdue ? 'text-destructive' : undefined}>
            {t('until', {
              date: format.dateTime(new Date(pickup.pickupExpiresAt), {
                dateStyle: 'short',
                timeStyle: 'short',
              }),
            })}
            {overdue ? ` · ${t('overdue')}` : ''}
          </span>
        )}
      </span>
    </button>
  );
}

function OrderCard({
  number,
  shiftOpen,
  cashRoundingStep,
  onShiftNotOpen,
  onStale,
  onHandedOver,
}: {
  number: string;
  shiftOpen: boolean | null;
  cashRoundingStep: number | null;
  onShiftNotOpen: () => void;
  onStale: () => void;
  onHandedOver: (receipt: HandoverReceipt) => void;
}) {
  const t = useTranslations('pos.pickups');
  const pos = useTranslations('pos');
  const errors = useTranslations('errors');
  const common = useTranslations('common');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const money = (amount: bigint | string) => formatMoney(amount, currency);
  const queryClient = useQueryClient();
  const loadOrder = useServerFn(getPickupOrder);
  const handOver = useServerFn(handOverPickup);
  const [method, setMethod] = useState<PaymentMethod>('pos_cash');
  const [received, setReceived] = useState('');
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  // The amounts of the last `pos_total_changed`: the server's cash due wins
  // while the outstanding amount is the same. The screen's own step can be
  // unknown (no right to read shifts) or stale (a new shift with another
  // step), and recomputing it would repeat the same refusal.
  const [serverDue, setServerDue] = useState<{
    total: string;
    cashDue: string;
  } | null>(null);

  const orderKey = [ORDER_KEY, number];
  const order = useQuery({
    queryKey: orderKey,
    queryFn: () => loadOrder({ data: { number } }),
    staleTime: 0,
  });

  function reloadOrder() {
    void queryClient.invalidateQueries({ queryKey: orderKey });
  }

  if (order.isError) {
    return (
      <div className="flex items-center gap-2">
        <p className="text-destructive">{t('card.loadFailed')}</p>
        <Button variant="outline" onClick={() => void order.refetch()}>
          {common('retry')}
        </Button>
      </div>
    );
  }
  if (!order.data) return null;
  if (!order.data.ok) {
    return (
      <Alert variant="destructive" role="alert">
        <AlertDescription>{errors(order.data.error)}</AlertDescription>
      </Alert>
    );
  }
  const current: PickupOrder = order.data.order;
  const outstanding = outstandingOf(current);
  const owes = outstanding > 0n;
  const ready = current.state === 'ready_for_pickup';
  const noShift = owes && shiftOpen === false;
  const recipient = current.shipment.recipient;
  const cashDue =
    method === 'pos_cash' &&
    serverDue !== null &&
    BigInt(serverDue.total) === outstanding
      ? BigInt(serverDue.cashDue)
      : cashDueOf(outstanding, method, cashRoundingStep);
  const rounding = cashDue - outstanding;
  const change: Change =
    owes && method === 'pos_cash'
      ? changeDue(cashDue, received, currency)
      : { status: 'empty' };

  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setNotice(null);
    setFailure(null);
    try {
      const result = await handOver({
        data: { number, ...handoverPayload(outstanding, method, cashDue) },
      });
      if (result.ok) {
        const paid = result.handover.payment !== null;
        onHandedOver({
          number,
          paid: paid ? outstanding.toString() : null,
          cashDue: paid && method === 'pos_cash' ? cashDue.toString() : null,
          method: paid ? method : null,
          change: paid && method === 'pos_cash' ? change : { status: 'empty' },
        });
        return;
      }
      const outcome = classifyHandover(result);
      switch (outcome.kind) {
        case 'totalChanged':
          // Nothing was written: show the new amount, the cashier presses again.
          setNotice(outcome);
          setServerDue({ total: outcome.total, cashDue: outcome.cashDue });
          reloadOrder();
          onStale();
          break;
        case 'stale':
          setNotice(outcome);
          reloadOrder();
          onStale();
          break;
        case 'shiftNotOpen':
          setNotice(outcome);
          onShiftNotOpen();
          break;
        case 'failure':
          setFailure(outcome.failure);
          if (outcome.failure.error === 'insufficientStock') reloadOrder();
          break;
      }
    } catch (caught) {
      if (isRedirect(caught)) throw caught;
      // The answer was lost: the order may be handed over; a retry finds out.
      setNotice({ kind: 'failed' });
      reloadOrder();
      onStale();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-lg font-semibold" data-testid="pickup-number">
        {t('card.number', { number: current.number })}
      </p>
      {current.contact && (
        <p className="text-sm">
          {t('card.buyer', {
            name: current.contact.name,
            phone: current.contact.phone,
          })}
        </p>
      )}
      {recipient && (
        <p className="text-sm">
          {t('card.recipient', {
            name: recipient.name,
            phone: recipient.phone,
          })}
        </p>
      )}
      {current.shipment.isAnonymous && (
        <p className="text-sm font-medium">{t('anonymous')}</p>
      )}
      {current.shipment.cardMessage && (
        <p className="text-sm">
          {t('card.message')}: <q>{current.shipment.cardMessage}</q>
        </p>
      )}
      {current.pickupExpiresAt !== null &&
        isOverdue(current.pickupExpiresAt) &&
        ready && <p className="text-destructive text-sm">{t('overdue')}</p>}
      <ul className="flex flex-col gap-1" aria-label={t('card.lines')}>
        {current.items.map((item) => (
          <li key={item.id} className="flex justify-between gap-4">
            <span>
              {item.productName}
              {item.sku ? ` (${item.sku})` : ''} × {item.qty}
            </span>
            <span>{money(item.total)}</span>
          </li>
        ))}
      </ul>
      <p className="text-xl font-semibold">
        {pos('total')}: {money(current.total)}
      </p>
      {BigInt(current.paymentTotal) > 0n && (
        <p className="text-sm">
          {t('card.alreadyPaid', { amount: money(current.paymentTotal) })}
        </p>
      )}

      {!ready && (
        <Alert role="alert">
          <AlertDescription>{t('errors.notReady')}</AlertDescription>
        </Alert>
      )}

      {ready && owes && (
        <>
          <p className="text-xl font-semibold" data-testid="pickup-outstanding">
            {t('card.outstanding', { amount: money(outstanding) })}
          </p>
          <fieldset className="flex flex-wrap items-center gap-4">
            <legend className="mb-1 text-sm font-medium">
              {pos('payment')}
            </legend>
            {(['pos_cash', 'pos_card'] as const).map((option) => (
              <label key={option} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="pickup-method"
                  checked={method === option}
                  disabled={pending}
                  onChange={() => setMethod(option)}
                />
                {option === 'pos_cash' ? pos('cash') : pos('card')}
              </label>
            ))}
          </fieldset>
          {method === 'pos_cash' && rounding !== 0n && (
            <p className="text-lg font-medium" data-testid="pickup-cash-due">
              {pos('cashDue', { amount: money(cashDue) })}{' '}
              <span className="text-muted-foreground text-sm">
                {pos('cashRounding', { amount: signed(rounding, money) })}
              </span>
            </p>
          )}
          {method === 'pos_cash' && (
            <div className="flex flex-col gap-1">
              <Label htmlFor="pickup-received">{pos('received')}</Label>
              <Input
                id="pickup-received"
                inputMode="decimal"
                autoComplete="off"
                className="max-w-48"
                value={received}
                onChange={(event) => setReceived(event.target.value)}
              />
              <p className="text-muted-foreground text-sm">
                {pos('receivedHint')}
              </p>
              <ChangeLine change={change} format={money} />
            </div>
          )}
        </>
      )}
      {ready && !owes && <p className="font-medium">{t('paidOnline')}</p>}

      {notice && <NoticeAlert notice={notice} money={money} />}
      {failure && (
        <DocumentError
          error={failure.error}
          shortages={failure.shortages}
          lines={current.items.flatMap((item) =>
            item.variantId && item.sku
              ? [
                  {
                    variantId: item.variantId,
                    sku: item.sku,
                    productName: item.productName,
                  },
                ]
              : [],
          )}
          rejectedMessage={errors('invalid')}
        />
      )}
      {noShift && (
        <p className="text-muted-foreground text-sm" role="status">
          {t('needShift')}
        </p>
      )}
      {ready && (
        <Button
          size="lg"
          className="self-start"
          disabled={pending || noShift}
          onClick={() => void submit()}
        >
          {pending ? t('submitting') : owes ? t('takePayment') : t('handOver')}
        </Button>
      )}
    </div>
  );
}

function NoticeAlert({
  notice,
  money,
}: {
  notice: Notice;
  money: (amount: string) => string;
}) {
  const t = useTranslations('pos.pickups');
  let text: string;
  switch (notice.kind) {
    case 'totalChanged':
      text =
        notice.cashDue === notice.total
          ? t('errors.totalChanged', { total: money(notice.total) })
          : t('errors.totalChangedCash', {
              total: money(notice.total),
              cashDue: money(notice.cashDue),
            });
      break;
    case 'stale':
      text = t(`errors.${notice.reason}`);
      break;
    case 'shiftNotOpen':
      text = t('needShift');
      break;
    case 'failed':
      text = t('errors.failed');
      break;
  }
  return (
    <Alert variant="destructive" role="alert">
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  );
}

function ChangeLine({
  change,
  format,
}: {
  change: Change;
  format: (amount: bigint) => string;
}) {
  const t = useTranslations('pos');
  switch (change.status) {
    case 'empty':
      return null;
    case 'invalid':
      return <p className="text-destructive text-sm">{t('changeInvalid')}</p>;
    case 'short':
      return (
        <p className="text-destructive text-sm">
          {t('changeShort', { amount: format(change.shortBy) })}
        </p>
      );
    case 'ok':
      return (
        <p className="text-lg font-medium">
          {t('change', { amount: format(change.change) })}
        </p>
      );
  }
}

function HandoverPanel({
  receipt,
  onBack,
}: {
  receipt: HandoverReceipt;
  onBack: () => void;
}) {
  const t = useTranslations('pos.pickups');
  const pos = useTranslations('pos');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const money = (amount: bigint | string) => formatMoney(amount, currency);
  return (
    <section
      aria-labelledby="pickup-done"
      className="flex max-w-xl flex-col gap-3 rounded-lg border p-4"
    >
      <h2 id="pickup-done" className="text-lg font-semibold">
        {t('done.title')}
      </h2>
      <p className="font-medium" data-testid="pickup-done-number">
        {pos('receipt.number', { number: receipt.number })}
      </p>
      {receipt.paid === null ? (
        <p>{t('paidOnline')}</p>
      ) : (
        <>
          <p className="text-xl font-semibold">
            {pos('total')}: {money(receipt.paid)}
          </p>
          <p>
            {pos('receipt.method')}:{' '}
            {receipt.method === 'pos_cash' ? pos('cash') : pos('card')}
          </p>
          {receipt.cashDue !== null && receipt.cashDue !== receipt.paid && (
            <p data-testid="pickup-done-cash-due">
              {pos('cashDue', { amount: money(receipt.cashDue) })}{' '}
              <span className="text-muted-foreground text-sm">
                {pos('cashRounding', {
                  amount: signed(
                    BigInt(receipt.cashDue) - BigInt(receipt.paid),
                    money,
                  ),
                })}
              </span>
            </p>
          )}
        </>
      )}
      {receipt.change.status === 'ok' && (
        <p className="text-lg font-medium">
          {pos('receipt.change')}: {money(receipt.change.change)}
        </p>
      )}
      <Button autoFocus className="self-start" onClick={onBack}>
        {t('done.back')}
      </Button>
    </section>
  );
}
