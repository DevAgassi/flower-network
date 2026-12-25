import { useEffect, useRef, useState } from 'react';
import { createFileRoute, isRedirect } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { useTranslations } from 'use-intl';
import { useAdjustmentLabel } from '#/components/adjustment-label';
import { ApprovalDialog } from '#/components/pos/approval-dialog';
import { BouquetBuilder } from '#/components/pos/bouquet-builder';
import { DiscountDialog } from '#/components/pos/discount-dialog';
import { OrderQueue } from '#/components/pos/order-queue';
import { PickupDesk } from '#/components/pos/pickup-desk';
import {
  LinePricing,
  TicketPricingPanel,
} from '#/components/pos/ticket-pricing';
import { ShiftBar } from '#/components/shifts/shift-bar';
import { DocumentError } from '#/components/documents/document-error';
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
import { useCurrency } from '#/documents/currency';
import { signed } from '#/documents/money';
import { requirePermission } from '#/lib/require-permission';
import { accessibleLocations } from '#/locations/accessible';
import {
  POS_TABS,
  type PosTab,
  posSearchSchema,
  resolveStore,
} from '#/pos/search';
import { usePosCounts } from '#/pos/use-pos-counts';
import { PICKUPS_COUNT_KEY, usePosFeed } from '#/pos/use-pos-feed';
import { bouquetUnitPrice } from '#/pos/bouquet';
import { type Approval, type Discount, pricingBlock } from '#/pos/discount';
import {
  type BouquetLine,
  type Change,
  type TicketLine,
  type TicketPricing,
  MAX_TICKET_LINES,
  addBouquet,
  addToTicket,
  cashDueOf,
  changeDue,
  changeQty,
  demandByVariant,
  hasDiscount,
  lineTotal,
  namedVariants,
  needsQuote,
  overAvailable,
  quotedLines,
  removeLine,
  replaceBouquet,
  saleBody,
  setAvailability,
  setLineDiscount,
  shortVariantIds,
  ticketTotal,
} from '#/pos/ticket';
import type { ApiError, Shortage } from '#/server/failure';
import { listLocations } from '#/server/locations.functions';
import {
  type CurrentShift,
  getCurrentShift,
} from '#/server/pos-shifts.functions';
import {
  type PosPaymentMethod,
  type PosProduct,
  type PosSale,
  completePosSale,
  quotePosTicket,
  searchPosProducts,
} from '#/server/pos.functions';

export const Route = createFileRoute('/_app/_authed/pos/')({
  beforeLoad: ({ context }) => requirePermission(context, 'pos:sell'),
  validateSearch: posSearchSchema,
  loader: () => listLocations({ data: { includeArchived: false } }),
  component: Pos,
});

function Pos() {
  const locations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const t = useTranslations('pos');

  // A counter sells from stores, not warehouses.
  const stores = accessibleLocations(locations, me.locations).filter(
    (location) => location.kind === 'store',
  );
  const store = resolveStore(stores, search.store);
  // A sale whose answer was lost locks the store: switching would drop the
  // ticket before the cashier learns whether it was sold.
  const [locked, setLocked] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      {stores.length === 0 ? (
        <p className="text-muted-foreground">{t('noStores')}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor="pos-store">{t('store')}</Label>
            {stores.length === 1 ? (
              <span id="pos-store" className="font-medium">
                {stores[0]?.name}
              </span>
            ) : (
              <Select
                disabled={locked}
                value={store?.id ?? ''}
                onValueChange={(id) =>
                  void navigate({ search: { store: id }, replace: true })
                }
              >
                <SelectTrigger id="pos-store" className="w-64">
                  <SelectValue placeholder={t('selectStore')} />
                </SelectTrigger>
                <SelectContent>
                  {stores.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      {candidate.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          {store ? (
            // The key drops the ticket and the shift when the store changes.
            <StoreDesk
              key={store.id}
              storeId={store.id}
              canManageShifts={me.permissions.includes('pos:shifts')}
              tab={search.tab ?? 'sale'}
              onTabChange={(tab) =>
                void navigate({
                  search: (prev) => ({ ...prev, tab }),
                  replace: true,
                })
              }
              onLockedChange={setLocked}
            />
          ) : (
            <p className="text-muted-foreground">{t('chooseStore')}</p>
          )}
        </>
      )}
    </div>
  );
}

/** The shift of the store above its counter: the ticket needs an open shift. */
function StoreDesk({
  storeId,
  canManageShifts,
  tab,
  onTabChange,
  onLockedChange,
}: {
  storeId: string;
  canManageShifts: boolean;
  tab: PosTab;
  onTabChange: (tab: PosTab) => void;
  onLockedChange: (locked: boolean) => void;
}) {
  const t = useTranslations('shifts.bar');
  const pos = useTranslations('pos');
  const common = useTranslations('common');
  const queryClient = useQueryClient();
  const loadShift = useServerFn(getCurrentShift);
  const [saleRefused, setSaleRefused] = useState(false);
  const shiftKey = ['pos-shift', storeId];
  // Without pos:shifts the shift cannot even be read: the API refuses a sale without one.
  const shift = useQuery({
    queryKey: shiftKey,
    queryFn: () => loadShift({ data: { locationId: storeId } }),
    enabled: canManageShifts,
    staleTime: 0,
  });

  function reload() {
    void queryClient.invalidateQueries({ queryKey: shiftKey });
  }

  const feed = usePosFeed(storeId);
  const counts = usePosCounts(storeId);

  const sale = (
    <Counter
      storeId={storeId}
      cashRoundingStep={shift.data?.current?.cashRoundingStep ?? null}
      onLockedChange={onLockedChange}
      onSold={() => {
        setSaleRefused(false);
        reload();
      }}
      onShiftNotOpen={() => {
        setSaleRefused(true);
        reload();
      }}
    />
  );
  // Both tabs stay mounted: switching must not drop the ticket or the open order.
  const tabs = (shiftOpen: boolean | null) => (
    <>
      <p className="text-muted-foreground text-sm" role="status">
        {feed.status === 'live'
          ? pos('orders.feed.live')
          : pos('orders.feed.reconnecting')}
      </p>
      {feed.newOrder !== null && (
        <Alert role="status">
          <AlertDescription>
            {pos('orders.feed.newOrder', { number: feed.newOrder })}
          </AlertDescription>
        </Alert>
      )}
      <div role="tablist" aria-label={pos('tabs.label')} className="flex gap-2">
        {POS_TABS.map((option) => (
          <Button
            key={option}
            role="tab"
            id={`pos-tab-${option}`}
            aria-selected={tab === option}
            aria-controls={`pos-panel-${option}`}
            variant={tab === option ? 'default' : 'outline'}
            onClick={() => onTabChange(option)}
          >
            {option === 'orders' && counts.orders !== null
              ? pos('tabs.withCount', {
                  label: pos('tabs.orders'),
                  count: counts.orders,
                })
              : option === 'pickups' && counts.pickups !== null
                ? pos('tabs.withCount', {
                    label: pos('tabs.pickups'),
                    count: counts.pickups,
                  })
                : pos(`tabs.${option}`)}
          </Button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="pos-panel-sale"
        aria-labelledby="pos-tab-sale"
        hidden={tab !== 'sale'}
        className="flex flex-col gap-4"
      >
        {shiftOpen === false ? (
          <p className="text-muted-foreground">{pos('tabs.saleNeedsShift')}</p>
        ) : (
          sale
        )}
      </div>
      <div
        role="tabpanel"
        id="pos-panel-pickups"
        aria-labelledby="pos-tab-pickups"
        hidden={tab !== 'pickups'}
      >
        <PickupDesk
          storeId={storeId}
          shiftOpen={shiftOpen}
          cashRoundingStep={shift.data?.current?.cashRoundingStep ?? null}
          onShiftNotOpen={() => {
            setSaleRefused(true);
            reload();
          }}
          onHandedOver={() => {
            reload();
            void queryClient.invalidateQueries({
              queryKey: [PICKUPS_COUNT_KEY, storeId],
            });
          }}
        />
      </div>
      <div
        role="tabpanel"
        id="pos-panel-orders"
        aria-labelledby="pos-tab-orders"
        hidden={tab !== 'orders'}
      >
        <OrderQueue storeId={storeId} />
      </div>
    </>
  );

  if (!canManageShifts) {
    return (
      <>
        <Alert role="status">
          <AlertDescription>{t('noPermission')}</AlertDescription>
        </Alert>
        {saleRefused && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{t('saleRefused')}</AlertDescription>
          </Alert>
        )}
        {tabs(null)}
      </>
    );
  }
  if (shift.isError) {
    return (
      <div className="flex items-center gap-2">
        <p className="text-destructive">{t('loadFailed')}</p>
        <Button variant="outline" onClick={() => void shift.refetch()}>
          {common('retry')}
        </Button>
      </div>
    );
  }
  if (!shift.data) return null;
  return (
    <>
      <ShiftBar
        storeId={storeId}
        current={shift.data}
        onChanged={() => {
          setSaleRefused(false);
          reload();
        }}
        onClosed={(closed) => {
          // Hide the ticket together with the report, not after the reload.
          queryClient.setQueryData<CurrentShift>(shiftKey, {
            current: null,
            lastClosed: {
              closedAt: closed.closedAt!,
              countedCash: closed.countedCash!,
            },
          });
          setSaleRefused(false);
          reload();
        }}
        saleRefused={saleRefused}
      />
      {tabs(shift.data.current !== null)}
    </>
  );
}

interface Receipt {
  sale: PosSale;
  change: Change;
}

type SaleError = { error: ApiError; shortages: Shortage[] } | 'failed';

function Counter({
  storeId,
  cashRoundingStep,
  onLockedChange,
  onSold,
  onShiftNotOpen,
}: {
  storeId: string;
  /** The cash rounding step of the open shift (never the settings); null = no rounding. */
  cashRoundingStep: number | null;
  /** A sale went through: the expected cash of the shift changed. */
  onSold: () => void;
  /** The API refused a sale: the store has no open shift. */
  onShiftNotOpen: () => void;
  /** Told when a lost answer locks the ticket, and when the lock lifts. */
  onLockedChange: (locked: boolean) => void;
}) {
  const t = useTranslations('pos');
  const common = useTranslations('common');
  const errors = useTranslations('errors');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const money = (amount: bigint | string) => formatMoney(amount, currency);
  const signedMoney = (amount: bigint) => signed(amount, money);
  const queryClient = useQueryClient();
  const searchProducts = useServerFn(searchPosProducts);
  const complete = useServerFn(completePosSale);
  const quoteTicket = useServerFn(quotePosTicket);

  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [lines, setLines] = useState<readonly TicketLine[]>([]);
  // The discount or the promo code of the whole ticket (POS-06).
  const [pricing, setPricing] = useState<TicketPricing>({});
  // What the open discount dialog is about: a line id, or the ticket.
  const [discounting, setDiscounting] = useState<
    { lineId: string } | 'ticket' | null
  >(null);
  // A manager's approval outlives an edit of the ticket while it covers the discount.
  const [approval, setApproval] = useState<Approval | null>(null);
  const [approving, setApproving] = useState(false);
  const [method, setMethod] = useState<PosPaymentMethod>('pos_cash');
  const [received, setReceived] = useState('');
  // One key per ticket: it survives retries of the same ticket (a lost answer, a
  // double click), so the API never sells it twice.
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  // Set after a definite refusal: the next edit of the ticket is a new ticket
  // for the API. After a lost answer the outcome is unknown, so the key stays.
  const renewKey = useRef(false);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<SaleError | null>(null);
  // The new total after `pos_total_changed`, waiting for the cashier's confirmation, with the cash due of it (minor units) and the total shown before.
  const [confirmTotal, setConfirmTotal] = useState<{
    total: string;
    cashDue: string;
    shown: bigint;
  } | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  // The bouquet builder: closed, a new bouquet, or an edit of a ticket line.
  const [builder, setBuilder] = useState<
    { mode: 'new' } | { mode: 'edit'; id: string } | null
  >(null);

  // The query text follows the input after a short pause; Enter does not wait.
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim().slice(0, 100)), 300);
    return () => clearTimeout(timer);
  }, [text]);

  const products = useInfiniteQuery({
    queryKey: ['pos-products', storeId, q],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      searchProducts({
        data: {
          locationId: storeId,
          q: q === '' ? undefined : q,
          cursor: pageParam,
        },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const found = products.data?.pages.flatMap((page) => page.items) ?? [];
  const inTicket = new Map(
    lines.flatMap((line) =>
      line.kind === 'variant' ? [[line.variantId, line.qty] as const] : [],
    ),
  );

  // After a lost answer the sale may exist with exactly this ticket: until a
  // retry gets an answer, the ticket and the method stay as they were sent, so
  // the retry (same key) cannot return a sale that differs from the screen.
  const locked = error === 'failed';
  useEffect(() => {
    onLockedChange(locked);
    // The counter unmounts when the shift closes: unlock the store selector.
    return () => onLockedChange(false);
  }, [locked, onLockedChange]);

  // Discounts, fees and promo codes are never computed here: the API quotes the
  // ticket with the same code that will sell it. A plain ticket needs no call.
  const body = saleBody(lines, pricing);
  const priced = needsQuote(lines, pricing);
  const quoteKey = ['pos-quote', storeId, JSON.stringify(body)];
  const quoted = useQuery({
    queryKey: quoteKey,
    queryFn: () => quoteTicket({ data: { locationId: storeId, ...body } }),
    enabled: priced,
    // Only a refused sale or an edit makes a new quote: the total the cashier
    // named must not change by itself, least of all while the ticket is locked.
    staleTime: Infinity,
    gcTime: 0,
    retry: 1,
  });
  const quote =
    priced && quoted.data?.ok && !quoted.isFetching ? quoted.data.quote : null;
  const quoteError =
    !priced || quoted.isFetching
      ? null
      : quoted.isError
        ? 'failed'
        : quoted.data && !quoted.data.ok
          ? quoted.data.error
          : null;
  const quotedById = quote ? quotedLines(lines, quote) : null;
  const block = quote ? pricingBlock(quote, approval) : null;

  /** Null while the total of a priced ticket is not known. */
  const total = priced
    ? quote
      ? BigInt(quote.total)
      : null
    : ticketTotal(lines);
  const cashDue =
    total === null ? null : cashDueOf(total, method, cashRoundingStep);
  const tooMany = overAvailable(lines);
  const discounted = hasDiscount(lines, pricing);

  /** Every change of the ticket goes through here. */
  function edit(
    change: (current: readonly TicketLine[]) => readonly TicketLine[],
  ) {
    if (locked) return;
    if (renewKey.current) {
      setIdempotencyKey(crypto.randomUUID());
      renewKey.current = false;
    }
    setConfirmTotal(null);
    setError(null);
    setLines(change);
    // The discount or the code of an emptied ticket is not for the next goods.
    if (change(lines).length === 0) setPricing({});
  }

  function editPricing(next: TicketPricing) {
    if (locked) return;
    edit((current) => current);
    setPricing(next);
  }

  function saveDiscount(discount: Discount | undefined) {
    if (discounting === 'ticket') {
      editPricing(discount ? { discount } : {});
    } else if (discounting) {
      const { lineId } = discounting;
      edit((current) => setLineDiscount(current, lineId, discount));
    }
    setDiscounting(null);
  }

  /** What a line costs on the screen: the quoted total, or an ellipsis while it is being computed. */
  function lineAmount(line: TicketLine): string {
    if (!priced) return money(lineTotal(line));
    const own = quotedById?.get(line.id);
    return own ? money(own.total) : '…';
  }

  const discountLine =
    discounting && discounting !== 'ticket'
      ? lines.find((line) => line.id === discounting.lineId)
      : undefined;

  function add(product: PosProduct) {
    edit((current) => addToTicket(current, product));
  }

  const editing =
    builder?.mode === 'edit'
      ? lines.find(
          (line): line is BouquetLine =>
            line.kind === 'bouquet' && line.id === builder.id,
        )
      : undefined;
  const shortIds = shortVariantIds(
    lines,
    error && error !== 'failed' ? error.shortages : [],
  );

  function chooseMethod(next: PosPaymentMethod) {
    if (locked) return;
    if (renewKey.current) {
      setIdempotencyKey(crypto.randomUUID());
      renewKey.current = false;
    }
    setConfirmTotal(null);
    setMethod(next);
  }

  function refreshProducts() {
    void queryClient.invalidateQueries({ queryKey: ['pos-products'] });
  }

  /** The sale was refused: the prices, the code or the limit may have changed. */
  function refreshQuote() {
    void queryClient.invalidateQueries({ queryKey: ['pos-quote', storeId] });
  }

  async function onSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    const needle = text.trim().slice(0, 100);
    setQ(needle);
    if (needle === '') return;
    try {
      const page = await queryClient.fetchQuery({
        queryKey: ['pos-lookup', storeId, needle],
        queryFn: () =>
          searchProducts({ data: { locationId: storeId, q: needle } }),
        staleTime: 0,
      });
      // A scanner types the SKU and presses Enter: an exact SKU, or the only result, goes on the ticket.
      const exact = page.items.filter(
        (item) => item.sku.toLowerCase() === needle.toLowerCase(),
      );
      const single =
        exact.length === 1
          ? exact[0]
          : page.items.length === 1 && page.nextCursor === null
            ? page.items[0]
            : undefined;
      if (single && single.availableQty > 0) {
        add(single);
        setText('');
        setQ('');
      }
    } catch (caught) {
      // The list below shows its own load error; a redirect (session gone) must go on.
      if (isRedirect(caught)) throw caught;
    }
  }

  async function submit(expected: bigint | null, due: bigint | null) {
    if (expected === null || due === null) return;
    if (inFlight.current || lines.length === 0) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await complete({
        data: {
          idempotencyKey,
          locationId: storeId,
          ...body,
          ...(approval && { approvalId: approval.id }),
          paymentMethod: method,
          expectedTotal: expected.toString(),
          ...(method === 'pos_cash' ? { expectedCashDue: due.toString() } : {}),
        },
      });
      if (result.ok) {
        setConfirmTotal(null);
        setReceipt({
          sale: result.sale,
          change:
            result.sale.payment.method === 'pos_cash'
              ? changeDue(
                  BigInt(result.sale.payment.amount) +
                    BigInt(result.sale.payment.cashRounding),
                  received,
                  currency,
                )
              : { status: 'empty' },
        });
        refreshProducts();
        onSold();
      } else if (result.error === 'shiftNotOpen') {
        // Definite refusal, nothing written: the shift bar explains and offers to open one.
        onShiftNotOpen();
      } else if (result.error === 'totalChanged') {
        // Nothing was written: the same key stays valid for the confirmed total.
        setConfirmTotal({
          total: result.total,
          cashDue: result.cashDue,
          shown: expected,
        });
        refreshProducts();
        refreshQuote();
      } else if (result.error === 'cashRoundsToZero') {
        // Nothing was written: the key stays; the cashier takes the card.
        setError({ error: result.error, shortages: [] });
      } else if (
        result.error === 'discountOverLimit' ||
        result.error === 'couponNotApplicable' ||
        result.error === 'saleTotalZero'
      ) {
        // Nothing was written: the key stays. The fresh quote shows what is wrong;
        // an approval the API did not take is of no use any more.
        if (result.error === 'discountOverLimit') setApproval(null);
        setConfirmTotal(null);
        setError({ error: result.error, shortages: [] });
        refreshQuote();
      } else {
        renewKey.current = true;
        const shortages = result.shortages ?? [];
        setError({ error: result.error, shortages });
        if (shortages.length > 0) {
          setLines((current) =>
            setAvailability(
              current,
              new Map(
                shortages.flatMap((s) =>
                  s.variantId ? [[s.variantId, s.available] as const] : [],
                ),
              ),
            ),
          );
        }
        refreshProducts();
        refreshQuote();
      }
    } catch (caught) {
      if (isRedirect(caught)) throw caught;
      // The answer was lost: the key stays, so a retry cannot sell twice.
      setError('failed');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  function newSale() {
    setLines([]);
    setPricing({});
    setApproval(null);
    setBuilder(null);
    setReceived('');
    setReceipt(null);
    setError(null);
    setConfirmTotal(null);
    setText('');
    setQ('');
    renewKey.current = false;
    setIdempotencyKey(crypto.randomUUID());
  }

  if (receipt) {
    return <ReceiptPanel receipt={receipt} onNewSale={newSale} />;
  }

  const change: Change =
    method === 'pos_cash' && cashDue !== null
      ? changeDue(cashDue, received, currency)
      : { status: 'empty' };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {(discounting === 'ticket' || discountLine) && (
        <DiscountDialog
          target={
            discountLine
              ? discountLine.kind === 'bouquet'
                ? discountLine.name
                : productTitle(discountLine.productName, discountLine.label)
              : null
          }
          initial={discountLine ? discountLine.discount : pricing.discount}
          onSave={saveDiscount}
          onClose={() => setDiscounting(null)}
        />
      )}
      {approving && quote && (
        <ApprovalDialog
          storeId={storeId}
          percent={quote.discountPercent}
          limitPercent={quote.limitPercent}
          onApproved={(given) => {
            setApproval(given);
            setApproving(false);
            setError(null);
          }}
          onClose={() => setApproving(false)}
        />
      )}
      {builder && (
        <BouquetBuilder
          // A fresh builder for every opened bouquet.
          key={builder.mode === 'edit' ? builder.id : 'new'}
          storeId={storeId}
          initial={
            editing
              ? {
                  name: editing.name,
                  qty: editing.qty,
                  components: editing.components,
                  fee: editing.fee,
                }
              : null
          }
          defaultName={t('bouquet.defaultName')}
          shortVariantIds={shortIds}
          otherDemand={demandByVariant(
            lines.filter((line) => line !== editing),
          )}
          onSave={(draft) => {
            edit((current) =>
              builder.mode === 'edit'
                ? replaceBouquet(current, builder.id, draft)
                : addBouquet(current, crypto.randomUUID(), draft),
            );
            setBuilder(null);
          }}
          onCancel={() => setBuilder(null)}
        />
      )}
      <section
        aria-labelledby="pos-search"
        className="flex flex-col gap-3"
        hidden={builder !== null}
      >
        <form onSubmit={(event) => void onSearchSubmit(event)}>
          <Label id="pos-search" htmlFor="pos-search-input">
            {t('searchLabel')}
          </Label>
          <Input
            id="pos-search-input"
            type="search"
            autoFocus
            autoComplete="off"
            value={text}
            maxLength={100}
            onChange={(event) => setText(event.target.value)}
          />
          <p className="text-muted-foreground text-sm">{t('searchHint')}</p>
        </form>
        {products.isError ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{t('loadFailed')}</AlertDescription>
          </Alert>
        ) : products.isPending ? null : found.length === 0 ? (
          <p className="text-muted-foreground">{t('noResults')}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {found.map((product) => {
              const full =
                (inTicket.get(product.variantId) ?? 0) >=
                Math.min(product.availableQty, 1000);
              return (
                <li key={product.variantId}>
                  <button
                    type="button"
                    className="hover:bg-accent flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left disabled:opacity-50"
                    disabled={locked || product.availableQty === 0 || full}
                    aria-label={t('add', {
                      name: productTitle(product.productName, product.label),
                    })}
                    onClick={() => add(product)}
                  >
                    <span className="flex flex-col">
                      <span className="font-medium">
                        {productTitle(product.productName, product.label)}
                      </span>
                      <span className="text-muted-foreground text-sm">
                        {product.sku}
                      </span>
                    </span>
                    <span className="flex flex-col items-end">
                      <span>{money(product.unitPrice)}</span>
                      <span className="text-muted-foreground text-sm">
                        {product.availableQty === 0
                          ? t('outOfStock')
                          : t('available', { qty: product.availableQty })}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {products.hasNextPage && (
          <Button
            variant="outline"
            className="self-start"
            disabled={products.isFetchingNextPage}
            onClick={() => void products.fetchNextPage()}
          >
            {common('showMore')}
          </Button>
        )}
      </section>

      <section aria-labelledby="pos-ticket" className="flex flex-col gap-3">
        <h2 id="pos-ticket" className="text-lg font-medium">
          {t('ticket')}
        </h2>
        <Button
          variant="outline"
          className="self-start"
          disabled={
            locked || builder !== null || lines.length >= MAX_TICKET_LINES
          }
          onClick={() => setBuilder({ mode: 'new' })}
        >
          {t('bouquet.open')}
        </Button>
        {lines.length === 0 ? (
          <p className="text-muted-foreground">{t('ticketEmpty')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.product')}</TableHead>
                <TableHead>{t('columns.qty')}</TableHead>
                <TableHead>{t('total')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line) => {
                if (line.kind === 'bouquet') {
                  return (
                    <TableRow key={line.id} data-testid="pos-bouquet-line">
                      <TableCell>
                        <div className="font-medium">{line.name}</div>
                        <div className="text-muted-foreground text-sm">
                          {t('bouquet.unit', {
                            price: money(bouquetUnitPrice(line.components)),
                          })}
                        </div>
                        <ul className="text-muted-foreground text-sm">
                          {line.components.map((component) => (
                            <li key={component.variantId}>
                              {productTitle(
                                component.productName,
                                component.label,
                              )}{' '}
                              ({component.sku}) × {component.qty}
                            </li>
                          ))}
                        </ul>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t('bouquet.edit', { name: line.name })}
                          disabled={locked || builder !== null}
                          onClick={() =>
                            setBuilder({ mode: 'edit', id: line.id })
                          }
                        >
                          {t('bouquet.editButton')}
                        </Button>
                        <LinePricing
                          line={line}
                          name={line.name}
                          disabled={locked || pricing.couponCode !== undefined}
                          onDiscount={() => setDiscounting({ lineId: line.id })}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={t('decrease', { name: line.name })}
                            disabled={locked || line.qty <= 1}
                            onClick={() =>
                              edit((current) => changeQty(current, line.id, -1))
                            }
                          >
                            −
                          </Button>
                          <span className="w-8 text-center">{line.qty}</span>
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={t('increase', { name: line.name })}
                            disabled={locked || line.qty >= 100}
                            onClick={() =>
                              edit((current) => changeQty(current, line.id, 1))
                            }
                          >
                            +
                          </Button>
                        </div>
                      </TableCell>
                      <TableCell>{lineAmount(line)}</TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t('remove', { name: line.name })}
                          disabled={locked}
                          onClick={() =>
                            edit((current) => removeLine(current, line.id))
                          }
                        >
                          ×
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                }
                const name = productTitle(line.productName, line.label);
                return (
                  <TableRow key={line.id}>
                    <TableCell>
                      <div className="font-medium">{name}</div>
                      <div className="text-muted-foreground text-sm">
                        {line.sku} · {money(line.unitPrice)}
                      </div>
                      <LinePricing
                        line={line}
                        name={name}
                        disabled={locked || pricing.couponCode !== undefined}
                        onDiscount={() => setDiscounting({ lineId: line.id })}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={t('decrease', { name })}
                          disabled={locked || line.qty <= 1}
                          onClick={() =>
                            edit((current) => changeQty(current, line.id, -1))
                          }
                        >
                          −
                        </Button>
                        <span className="w-8 text-center">{line.qty}</span>
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={t('increase', { name })}
                          disabled={
                            locked ||
                            line.qty >= Math.min(line.availableQty, 1000)
                          }
                          onClick={() =>
                            edit((current) => changeQty(current, line.id, 1))
                          }
                        >
                          +
                        </Button>
                      </div>
                    </TableCell>
                    <TableCell>{lineAmount(line)}</TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t('remove', { name })}
                        disabled={locked}
                        onClick={() =>
                          edit((current) => removeLine(current, line.id))
                        }
                      >
                        ×
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {tooMany.map((over) => (
          <Alert key={over.variantId} variant="destructive" role="alert">
            <AlertDescription>
              {t('overAvailable', {
                name: over.productName,
                sku: over.sku,
                available: over.availableQty,
              })}
            </AlertDescription>
          </Alert>
        ))}
        {lines.length > 0 && (
          <TicketPricingPanel
            pricing={pricing}
            discounted={discounted}
            quote={quote}
            locked={locked}
            onDiscount={() => setDiscounting('ticket')}
            onCoupon={(couponCode) =>
              editPricing(couponCode === undefined ? {} : { couponCode })
            }
          />
        )}
        {quoteError && (
          <Alert variant="destructive" role="alert">
            <AlertDescription className="flex flex-col gap-2">
              <p>
                {quoteError === 'failed'
                  ? t('totals.failed')
                  : errors(quoteError)}
              </p>
              <Button
                variant="outline"
                className="self-start"
                onClick={() => void quoted.refetch()}
              >
                {common('retry')}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        <p className="text-xl font-semibold" data-testid="pos-total">
          {t('total')}: {total === null ? '…' : money(total)}
        </p>
        {total !== null && cashDue !== null && cashDue !== total && (
          <p className="text-lg font-medium" data-testid="pos-cash-due">
            {t('cashDue', { amount: money(cashDue) })}{' '}
            <span className="text-muted-foreground text-sm">
              {t('cashRounding', { amount: signedMoney(cashDue - total) })}
            </span>
          </p>
        )}

        <fieldset className="flex flex-wrap items-center gap-4">
          <legend className="mb-1 text-sm font-medium">{t('payment')}</legend>
          {(['pos_cash', 'pos_card'] as const).map((option) => (
            <label key={option} className="flex items-center gap-2">
              <input
                type="radio"
                name="pos-method"
                checked={method === option}
                disabled={locked}
                onChange={() => chooseMethod(option)}
              />
              {option === 'pos_cash' ? t('cash') : t('card')}
            </label>
          ))}
        </fieldset>
        {method === 'pos_cash' && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="pos-received">{t('received')}</Label>
            <Input
              id="pos-received"
              inputMode="decimal"
              autoComplete="off"
              className="max-w-48"
              value={received}
              onChange={(event) => setReceived(event.target.value)}
            />
            <p className="text-muted-foreground text-sm">{t('receivedHint')}</p>
            <ChangeLine change={change} format={money} />
          </div>
        )}

        {!locked && block === 'zero' && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{errors('saleTotalZero')}</AlertDescription>
          </Alert>
        )}
        {!locked && quote && block === 'approval' && (
          <Alert role="status" data-testid="pos-approval-needed">
            <AlertDescription className="flex flex-col gap-2">
              <p>
                {t('approval.needed', {
                  percent: quote.discountPercent,
                  limit: quote.limitPercent,
                })}
              </p>
              <Button className="self-start" onClick={() => setApproving(true)}>
                {t('approval.open')}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {quote?.approvalRequired && approval && block !== 'approval' && (
          <p className="text-sm" role="status" data-testid="pos-approved">
            {t('approval.given', {
              name: approval.approvedBy,
              percent: approval.maxPercent,
            })}
          </p>
        )}
        {error === 'failed' && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{t('failed')}</AlertDescription>
          </Alert>
        )}
        {error && error !== 'failed' && (
          <DocumentError
            error={error.error}
            shortages={error.shortages}
            lines={namedVariants(lines)}
            rejectedMessage={errors('invalid')}
          />
        )}
        {confirmTotal !== null ? (
          <Alert role="alert">
            <AlertDescription className="flex flex-col gap-2">
              {BigInt(confirmTotal.total) === confirmTotal.shown ? (
                // Same price, another rounding: a new shift opened with another step.
                <p>
                  {t('cashDueChanged', {
                    cashDue: money(confirmTotal.cashDue),
                  })}
                </p>
              ) : (
                <>
                  <p>
                    {t('totalChanged', {
                      total: money(confirmTotal.total),
                      shown: money(confirmTotal.shown),
                    })}
                  </p>
                  {method === 'pos_cash' && (
                    <p>
                      {t('cashDue', { amount: money(confirmTotal.cashDue) })}
                    </p>
                  )}
                </>
              )}
              <Button
                className="self-start"
                disabled={pending}
                onClick={() =>
                  void submit(
                    BigInt(confirmTotal.total),
                    BigInt(confirmTotal.cashDue),
                  )
                }
              >
                {t('confirmTotal', { total: money(confirmTotal.total) })}
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <Button
            size="lg"
            className="self-start"
            disabled={
              pending ||
              lines.length === 0 ||
              tooMany.length > 0 ||
              total === null ||
              // A locked ticket was sent as it is: only its repeat tells whether it was sold.
              (block !== null && !locked)
            }
            onClick={() => void submit(total, cashDue)}
          >
            {pending ? t('submitting') : t('submit')}
          </Button>
        )}
      </section>
    </div>
  );
}

function productTitle(name: string, label: readonly string[]): string {
  return label.length > 0 ? `${name} (${label.join(', ')})` : name;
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

function ReceiptPanel({
  receipt: { sale, change },
  onNewSale,
}: {
  receipt: Receipt;
  onNewSale: () => void;
}) {
  const t = useTranslations('pos');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const money = (amount: bigint | string) => formatMoney(amount, currency);
  const signedMoney = (amount: bigint) => signed(amount, money);
  const adjustmentLabel = useAdjustmentLabel(sale.items);
  return (
    <section
      aria-labelledby="pos-receipt"
      className="flex max-w-xl flex-col gap-3 rounded-lg border p-4"
    >
      <h2 id="pos-receipt" className="text-lg font-semibold">
        {t('receipt.title')}
      </h2>
      <p className="font-medium" data-testid="pos-receipt-number">
        {t('receipt.number', { number: sale.number })}
      </p>
      <ul className="flex flex-col gap-1">
        {sale.items.map((item) => (
          <li key={item.id} className="flex justify-between gap-4">
            <span className="flex flex-col">
              <span>
                {item.productName}
                {item.sku ? ` (${item.sku})` : ''} × {item.qty}
              </span>
              {item.components.length > 0 && (
                <ul
                  className="text-muted-foreground pl-4 text-sm"
                  data-testid="pos-receipt-components"
                >
                  {item.components.map((component) => (
                    <li key={component.variantId}>
                      {component.productName} ({component.sku}) ×{' '}
                      {component.qty}
                    </li>
                  ))}
                </ul>
              )}
            </span>
            <span>{money(BigInt(item.unitPrice) * BigInt(item.qty))}</span>
          </li>
        ))}
        {sale.adjustments
          .filter((adjustment) => adjustment.amount !== '0')
          .map((adjustment, index) => (
            <li
              key={`adjustment-${index}`}
              className="text-muted-foreground flex justify-between gap-4"
              data-testid="pos-receipt-adjustment"
            >
              <span>{adjustmentLabel(adjustment)}</span>
              <span>{signedMoney(BigInt(adjustment.amount))}</span>
            </li>
          ))}
      </ul>
      <p className="text-xl font-semibold">
        {t('total')}: {money(sale.total)}
      </p>
      <p>
        {t('receipt.method')}:{' '}
        {sale.payment.method === 'pos_cash' ? t('cash') : t('card')}
      </p>
      {sale.payment.method === 'pos_cash' &&
        BigInt(sale.payment.cashRounding) !== 0n && (
          <p data-testid="pos-receipt-cash-due">
            {t('cashDue', {
              amount: money(
                BigInt(sale.payment.amount) + BigInt(sale.payment.cashRounding),
              ),
            })}{' '}
            <span className="text-muted-foreground text-sm">
              {t('cashRounding', {
                amount: signedMoney(BigInt(sale.payment.cashRounding)),
              })}
            </span>
          </p>
        )}
      {change.status === 'ok' && (
        <p className="text-lg font-medium">
          {t('receipt.change')}: {money(change.change)}
        </p>
      )}
      <Button autoFocus className="self-start" onClick={onNewSale}>
        {t('receipt.newSale')}
      </Button>
    </section>
  );
}
