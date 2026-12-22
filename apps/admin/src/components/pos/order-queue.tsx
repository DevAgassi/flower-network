import { useState } from 'react';
import { isRedirect } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useTranslations } from 'use-intl';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { useCurrency } from '#/documents/currency';
import {
  QUEUE_GROUPS,
  type QueueEvent,
  groupQueue,
  leftQueue,
  nextAction,
  slotOverdue,
} from '#/pos/queue';
import {
  QUEUE_COUNT_KEY,
  QUEUE_KEY,
  QUEUE_ORDER_KEY,
} from '#/pos/use-pos-feed';
import { transitionOrder } from '#/server/orders.functions';
import {
  type PosQueueOrder,
  type StaffOrder,
  getQueueOrder,
  listPosQueue,
} from '#/server/pos-orders.functions';

type Notice = 'stale' | 'failed';

/**
 * The Orders tab of the counter (POS-03): the online orders of the store in
 * three groups (new, assembling, with the courier), the order card and the one
 * button that moves the selected order to its next step. Works without an open
 * shift: no money is taken here.
 */
export function OrderQueue({ storeId }: { storeId: string }) {
  const t = useTranslations('pos.orders');
  const common = useTranslations('common');
  const loadList = useServerFn(listPosQueue);
  const [selected, setSelected] = useState<string | null>(null);

  const list = useInfiniteQuery({
    queryKey: [QUEUE_KEY, storeId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      loadList({ data: { locationId: storeId, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    staleTime: 0,
  });
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const groups = groupQueue(items);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section aria-labelledby="queue-list" className="flex flex-col gap-4">
        <h2 id="queue-list" className="text-lg font-medium">
          {t('title')}
        </h2>
        {list.isError ? (
          <div className="flex items-center gap-2">
            <p className="text-destructive">{t('loadFailed')}</p>
            <Button variant="outline" onClick={() => void list.refetch()}>
              {common('retry')}
            </Button>
          </div>
        ) : list.isPending ? null : items.length === 0 ? (
          <p className="text-muted-foreground">{t('empty')}</p>
        ) : (
          QUEUE_GROUPS.map((group) => (
            <div key={group} className="flex flex-col gap-1">
              <h3 className="font-medium">
                {t(`groups.${group}`)} ({groups[group].length})
              </h3>
              {groups[group].length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {t('groupEmpty')}
                </p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {groups[group].map((order) => (
                    <li key={order.number}>
                      <QueueRow
                        order={order}
                        active={order.number === selected}
                        onSelect={() => setSelected(order.number)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))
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

      <section aria-labelledby="queue-card" className="flex flex-col gap-3">
        <h2 id="queue-card" className="text-lg font-medium">
          {t('card.title')}
        </h2>
        {selected === null ? (
          <p className="text-muted-foreground">{t('card.choose')}</p>
        ) : (
          <QueueCard
            // A fresh card for every order.
            key={selected}
            number={selected}
            storeId={storeId}
            onMoved={(order) => {
              // The order left the queue states (completed, returned): nothing to show.
              if (leftQueue(order.state)) setSelected(null);
            }}
          />
        )}
      </section>
    </div>
  );
}

function QueueRow({
  order,
  active,
  onSelect,
}: {
  order: PosQueueOrder;
  active: boolean;
  onSelect: () => void;
}) {
  const t = useTranslations('pos.orders');
  const format = useFormatter();
  const overdue = order.state === 'in_delivery' && slotOverdue(order.slotEnd);
  const window =
    order.slotStart !== null && order.slotEnd !== null
      ? `${format.dateTime(new Date(order.slotStart), { timeStyle: 'short' })}–${format.dateTime(new Date(order.slotEnd), { timeStyle: 'short' })}`
      : null;
  return (
    <button
      type="button"
      aria-pressed={active}
      className="hover:bg-accent flex w-full items-start justify-between gap-3 rounded-md border px-3 py-2 text-left aria-pressed:border-primary"
      onClick={onSelect}
    >
      <span className="flex flex-col">
        <span className="font-medium">{order.number}</span>
        <span className="text-sm">
          {order.recipientName ?? order.contactName ?? ''}
          {order.isAnonymous ? ` · ${t('anonymous')}` : ''}
        </span>
        <span className="text-muted-foreground text-sm">
          {t('items', { count: order.itemCount })}
        </span>
      </span>
      <span className="flex flex-col items-end text-sm">
        <span className="font-medium">
          {order.shipmentMethod === 'pickup' ? t('pickup') : t('courier')}
        </span>
        {window !== null && (
          <span className={overdue ? 'text-destructive' : undefined}>
            {window}
            {overdue ? ` · ${t('slotOverdue')}` : ''}
          </span>
        )}
        <span className="text-muted-foreground">
          {t('placed', {
            time: format.dateTime(new Date(order.placedAt), {
              dateStyle: 'short',
              timeStyle: 'short',
            }),
          })}
        </span>
      </span>
    </button>
  );
}

function QueueCard({
  number,
  storeId,
  onMoved,
}: {
  number: string;
  storeId: string;
  onMoved: (order: StaffOrder) => void;
}) {
  const t = useTranslations('pos.orders');
  const pos = useTranslations('pos');
  const errors = useTranslations('errors');
  const common = useTranslations('common');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const money = (amount: bigint | string) => formatMoney(amount, currency);
  const format = useFormatter();
  const queryClient = useQueryClient();
  const loadOrder = useServerFn(getQueueOrder);
  const move = useServerFn(transitionOrder);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const orderKey = [QUEUE_ORDER_KEY, number];
  const order = useQuery({
    queryKey: orderKey,
    queryFn: () => loadOrder({ data: { number } }),
    staleTime: 0,
  });

  function reload() {
    void queryClient.invalidateQueries({ queryKey: orderKey });
    void queryClient.invalidateQueries({ queryKey: [QUEUE_KEY, storeId] });
    void queryClient.invalidateQueries({
      queryKey: [QUEUE_COUNT_KEY, storeId],
    });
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
  const current: StaffOrder = order.data.order;
  const shipment = current.shipment;
  const queueState =
    current.state === 'confirmed' ||
    current.state === 'assembling' ||
    current.state === 'in_delivery'
      ? current.state
      : null;
  const action = queueState && nextAction(queueState, shipment.method);

  async function submit(event: QueueEvent) {
    setPending(true);
    setNotice(null);
    try {
      const result = await move({ data: { number, event } });
      if (result.ok) {
        reload();
        onMoved(result.order);
        return;
      }
      // Someone else moved it (409) or the step is refused: show the truth.
      setNotice(result.error === 'stale' ? 'stale' : 'failed');
      reload();
    } catch (caught) {
      if (isRedirect(caught)) throw caught;
      setNotice('failed');
      reload();
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-lg font-semibold" data-testid="queue-number">
        {t('card.number', { number: current.number })}
      </p>
      <p className="text-sm">
        {t('card.status', { state: t(`states.${current.state}`) })}
      </p>
      <p className="text-sm">
        {shipment.method === 'pickup' ? t('pickup') : t('courier')}
        {shipment.slotStart !== null && shipment.slotEnd !== null
          ? ` · ${format.dateTime(new Date(shipment.slotStart), { dateStyle: 'short', timeStyle: 'short' })}–${format.dateTime(new Date(shipment.slotEnd), { timeStyle: 'short' })}`
          : ''}
      </p>
      {shipment.address && (
        <p className="text-sm">
          {t('card.address', { address: shipment.address })}
        </p>
      )}
      {current.contact && (
        <p className="text-sm">
          {t('card.buyer', {
            name: current.contact.name,
            phone: current.contact.phone,
          })}
        </p>
      )}
      {shipment.recipient && (
        <p className="text-sm">
          {t('card.recipient', {
            name: shipment.recipient.name,
            phone: shipment.recipient.phone,
          })}
        </p>
      )}
      {shipment.isAnonymous && (
        <p className="text-sm font-medium">{t('anonymous')}</p>
      )}
      {shipment.cardMessage && (
        <p className="text-sm">
          {t('card.message')}: <q>{shipment.cardMessage}</q>
        </p>
      )}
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
      {notice && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t(`errors.${notice}`)}</AlertDescription>
        </Alert>
      )}
      {action ? (
        <Button
          size="lg"
          className="self-start"
          disabled={pending}
          onClick={() => void submit(action.event)}
        >
          {pending ? t('working') : t(`actions.${action.label}`)}
        </Button>
      ) : (
        <p className="text-muted-foreground text-sm">{t('card.noAction')}</p>
      )}
    </div>
  );
}
