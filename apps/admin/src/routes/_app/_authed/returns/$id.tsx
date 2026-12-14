import { type FormEvent, useState } from 'react';
import {
  Link,
  createFileRoute,
  notFound,
  useRouter,
} from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatMoney } from '@flower/i18n/react';
import { useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import {
  ReturnError,
  refusedOf,
  returnableOf,
} from '#/components/return-error';
import { ReturnForm, type ReturnFormValues } from '#/components/return-form';
import { ReturnStateBadge } from '#/components/return-state-badge';
import { RefundStateBadge } from '#/components/refund-state-badge';
import { ReturnView } from '#/components/return-view';
import { Button } from '#/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog';
import { Label } from '#/components/ui/label';
import { Textarea } from '#/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { useCurrency } from '#/documents/currency';
import { MAX_REFUND_NOTE } from '#/refunds/form';
import { canAccessLocation } from '#/locations/accessible';
import type { Failure } from '#/server/failure';
import { listLocations } from '#/server/locations.functions';
import { listRefunds } from '#/server/refunds.functions';
import {
  cancelReturn,
  getOrderForReturn,
  getReturn,
  receiveReturn,
  updateReturn,
  waiveReturnRefund,
} from '#/server/returns.functions';

export const Route = createFileRoute('/_app/_authed/returns/$id')({
  loader: async ({ params }) => {
    // Archived locations too: a return may name one.
    const [ret, locations] = await Promise.all([
      getReturn({ data: { id: params.id } }),
      listLocations({ data: { includeArchived: true } }),
    ]);
    if (!ret) throw notFound();
    // The edit form lists the lines of the order.
    const order =
      ret.state === 'authorized'
        ? await getOrderForReturn({ data: { number: ret.orderNumber } })
        : null;
    return { ret, order, locations };
  },
  component: ReturnDetail,
});

type Action = 'receive' | 'cancel';

function ReturnDetail() {
  const { ret, order, locations } = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('returns.detail');
  const common = useTranslations('common');
  const router = useRouter();
  const update = useServerFn(updateReturn);
  const receive = useServerFn(receiveReturn);
  const cancel = useServerFn(cancelReturn);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirm, setConfirm] = useState<Action | null>(null);
  const [waiving, setWaiving] = useState(false);

  const editable =
    ret.state === 'authorized' &&
    me.permissions.includes('orders:return') &&
    canAccessLocation(me.locations, ret.locationId);
  // The API rule: something is still due (received, not closed yet, the
  // order still holds money).
  const canWaive =
    BigInt(ret.refundDue) > 0n &&
    me.permissions.includes('payments:refund') &&
    canAccessLocation(me.locations, ret.locationId);
  const locationName =
    locations.find((location) => location.id === ret.locationId)?.name ??
    ret.locationId.slice(0, 8);

  /** Runs a call: reloads the return after a success or a 409 (the state changed meanwhile). */
  async function run(
    call: () => Promise<{ ok: true } | Failure>,
    after?: () => void,
  ) {
    setPending(true);
    setFailure(null);
    setSaved(false);
    try {
      const result = await call();
      after?.();
      if (result.ok) {
        await router.invalidate();
      } else {
        setFailure(result);
        if (result.error === 'documentStatusChanged') await router.invalidate();
      }
      return result.ok;
    } finally {
      setPending(false);
    }
  }

  async function onSave(values: ReturnFormValues) {
    const ok = await run(() =>
      // The whole return: `items` replaces the items, `null` clears the note.
      update({ data: { id: ret.id, ...values } }),
    );
    setSaved(ok);
  }

  async function onConfirm(action: Action) {
    const call = action === 'receive' ? receive : cancel;
    await run(
      () => call({ data: { id: ret.id } }),
      () => setConfirm(null),
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/returns">{common('back')}</Link>
        </Button>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">{ret.number}</h1>
          <ReturnStateBadge state={ret.state} />
        </div>
      </div>
      <ReturnError failure={failure} />
      {saved && !failure && (
        <p role="status" className="text-sm">
          {t('saved')}
        </p>
      )}
      {editable && order ? (
        // key: a saved or reloaded return starts the form from the server's values
        <ReturnForm
          key={`form:${ret.id}:${ret.updatedAt}`}
          lines={order.items}
          initial={{
            reason: ret.reason,
            note: ret.note,
            items: ret.items.map((item) => ({
              orderItemId: item.orderItemId,
              qty: item.qty,
              decision: item.decision,
            })),
          }}
          returnable={returnableOf(failure)}
          refused={refusedOf(failure)}
          submitLabel={common('save')}
          pending={pending}
          onSubmit={(values) => void onSave(values)}
          actions={({ dirty }) => (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={pending || dirty}
                onClick={() => setConfirm('receive')}
              >
                {t('receive')}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setConfirm('cancel')}
              >
                {t('cancel')}
              </Button>
              {dirty && (
                <span className="text-muted-foreground text-sm">
                  {t('saveBeforeReceive')}
                </span>
              )}
            </>
          )}
        />
      ) : (
        <ReturnView ret={ret} locationName={locationName} />
      )}
      {canWaive && (
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => setWaiving(true)}
          >
            {t('waive')}
          </Button>
        </div>
      )}
      <WaiveDialog
        key={`waive:${ret.id}:${waiving}`}
        open={waiving}
        onOpenChange={setWaiving}
        returnId={ret.id}
        number={ret.number}
      />
      {ret.state === 'received' && (
        <ReturnRefunds
          returnId={ret.id}
          orderNumber={ret.orderNumber}
          canRefund={
            me.permissions.includes('payments:refund') &&
            canAccessLocation(me.locations, ret.locationId)
          }
        />
      )}
      <ConfirmDialog
        open={confirm === 'receive'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t('receiveTitle', { number: ret.number })}
        description={t('receiveDescription')}
        confirmLabel={t('receive')}
        destructive={false}
        pending={pending}
        onConfirm={() => void onConfirm('receive')}
      />
      <ConfirmDialog
        open={confirm === 'cancel'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t('cancelTitle', { number: ret.number })}
        description={t('cancelDescription')}
        confirmLabel={t('cancel')}
        pending={pending}
        onConfirm={() => void onConfirm('cancel')}
      />
    </div>
  );
}

/** The refunds of a received return and the way to a new one (payments:refund). */
function ReturnRefunds({
  returnId,
  orderNumber,
  canRefund,
}: {
  returnId: string;
  orderNumber: string;
  canRefund: boolean;
}) {
  const t = useTranslations('returns.refunds');
  const columns = useTranslations('refunds.columns');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const list = useServerFn(listRefunds);
  const refunds = useQuery({
    queryKey: ['return-refunds', returnId],
    queryFn: () => list({ data: { returnId, limit: 200 } }),
  });
  const items = refunds.data?.items ?? [];

  return (
    <section className="flex flex-col gap-3" aria-labelledby="return-refunds">
      <div className="flex items-center gap-4">
        <h2 id="return-refunds" className="text-lg font-medium">
          {t('title')}
        </h2>
        {canRefund && (
          <Button asChild variant="outline" size="sm">
            <Link
              to="/refunds/new"
              search={{ order: orderNumber, return: returnId }}
            >
              {t('refund')}
            </Link>
          </Button>
        )}
      </div>
      {refunds.isError ? (
        <p className="text-destructive">{t('loadFailed')}</p>
      ) : refunds.isPending ? null : items.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{columns('number')}</TableHead>
              <TableHead className="text-right">{columns('amount')}</TableHead>
              <TableHead>{columns('state')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((refund) => (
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
                <TableCell className="text-right">
                  {formatMoney(refund.amount, currency)}
                </TableCell>
                <TableCell>
                  <RefundStateBadge state={refund.state} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

/** Closing a received return without a refund: a note is required. */
function WaiveDialog({
  open,
  onOpenChange,
  returnId,
  number,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnId: string;
  number: string;
}) {
  const t = useTranslations('returns.waive');
  const common = useTranslations('common');
  const router = useRouter();
  const queryClient = useQueryClient();
  const waive = useServerFn(waiveReturnRefund);
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = note.trim();
    if (text === '' || text.length > MAX_REFUND_NOTE) {
      setMissing(true);
      return;
    }
    setMissing(false);
    setPending(true);
    setFailure(null);
    try {
      const result = await waive({ data: { id: returnId, note: text } });
      if (result.ok) {
        onOpenChange(false);
      } else {
        setFailure(result);
      }
      // A 409 means the return changed meanwhile: reload it either way.
      if (result.ok || result.error !== 'invalid') {
        await queryClient.invalidateQueries({
          queryKey: ['refund-due-returns'],
        });
        await router.invalidate();
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>{t('title', { number })}</DialogTitle>
            <DialogDescription>{t('description')}</DialogDescription>
          </DialogHeader>
          <ReturnError failure={failure} />
          <div className="flex flex-col gap-2">
            <Label htmlFor="waive-note">{t('note')}</Label>
            <Textarea
              id="waive-note"
              rows={3}
              maxLength={MAX_REFUND_NOTE}
              aria-invalid={missing}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            {missing && (
              <p role="alert" className="text-destructive text-sm">
                {t('noteMissing')}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              {common('cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {t('submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
