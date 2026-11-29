import { Link, createFileRoute, notFound } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { DocumentError } from '#/components/documents/document-error';
import { DocumentStatusBadge } from '#/components/documents/document-status-badge';
import { StockTransferClose } from '#/components/stock-transfer-close';
import {
  StockTransferForm,
  type TransferFormValues,
} from '#/components/stock-transfer-form';
import { StockTransferReceive } from '#/components/stock-transfer-receive';
import { StockTransferView } from '#/components/stock-transfer-view';
import { Button } from '#/components/ui/button';
import { useDocumentActions } from '#/documents/use-document-actions';
import { accessibleLocations, canAccessLocation } from '#/locations/accessible';
import { listLocations } from '#/server/locations.functions';
import {
  cancelStockTransfer,
  closeStockTransfer,
  getStockTransfer,
  receiveStockTransfer,
  shipStockTransfer,
  updateStockTransfer,
} from '#/server/stock-transfers.functions';

export const Route = createFileRoute('/_app/_authed/stock-transfers/$id')({
  loader: async ({ params }) => {
    // Archived locations too: a transfer may name one.
    const [transfer, locations] = await Promise.all([
      getStockTransfer({ data: { id: params.id } }),
      listLocations({ data: { includeArchived: true } }),
    ]);
    if (!transfer) throw notFound();
    return { transfer, locations };
  },
  component: StockTransferDetail,
});

type Action = 'ship' | 'cancel' | 'close';

function StockTransferDetail() {
  const { transfer, locations } = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('stockTransfers.detail');
  const rejected = useTranslations('stockTransfers.errors')('rejected');
  const closeT = useTranslations('stockTransfers.close');
  const common = useTranslations('common');
  const update = useServerFn(updateStockTransfer);
  const ship = useServerFn(shipStockTransfer);
  const cancel = useServerFn(cancelStockTransfer);
  const receive = useServerFn(receiveStockTransfer);
  const close = useServerFn(closeStockTransfer);
  const actions = useDocumentActions<Action, TransferFormValues>({
    // The whole document: `items` replaces the lines, `null` clears the note.
    save: (values) => update({ data: { id: transfer.id, ...values } }),
    actions: {
      ship: () => ship({ data: { id: transfer.id } }),
      cancel: () => cancel({ data: { id: transfer.id } }),
    },
  });
  const { pending, error, shortages, saved, confirm } = actions;

  const canTransfer = me.permissions.includes('inventory:transfer');
  const canClose = me.permissions.includes('inventory:transfer_close');
  const showCosts = me.permissions.includes('inventory:costs');
  const atSender = canAccessLocation(me.locations, transfer.fromLocationId);
  const atReceiver = canAccessLocation(me.locations, transfer.toLocationId);

  const editable = transfer.status === 'draft' && canTransfer && atSender;
  const receivable = transfer.status === 'shipped' && canTransfer && atReceiver;
  const closable =
    transfer.status === 'received' && canClose && (atSender || atReceiver);
  const locationName = (id: string) =>
    locations.find((location) => location.id === id)?.name ?? id.slice(0, 8);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/stock-transfers">{common('back')}</Link>
        </Button>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">{transfer.number}</h1>
          <DocumentStatusBadge status={transfer.status} />
        </div>
      </div>
      <DocumentError
        error={error}
        shortages={shortages}
        lines={transfer.items}
        rejectedMessage={rejected}
      />
      {saved && !error && (
        <p role="status" className="text-sm">
          {t('saved')}
        </p>
      )}
      {editable ? (
        // key: a saved or reloaded draft starts the form from the server's values
        <StockTransferForm
          key={`form:${transfer.id}:${transfer.updatedAt}`}
          transfer={transfer}
          senders={accessibleLocations(locations, me.locations)}
          allLocations={locations}
          submitLabel={common('save')}
          pending={pending}
          onSubmit={actions.save}
          actions={({ dirty }) => (
            <>
              <Button
                type="button"
                disabled={pending || dirty}
                onClick={() => actions.ask('ship')}
              >
                {t('ship')}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => actions.ask('cancel')}
              >
                {t('cancel')}
              </Button>
              {dirty && (
                <span className="text-muted-foreground text-sm">
                  {t('saveBeforeShip')}
                </span>
              )}
            </>
          )}
        />
      ) : receivable ? (
        <>
          <p className="text-muted-foreground">
            {locationName(transfer.fromLocationId)} {'→'}{' '}
            {locationName(transfer.toLocationId)}
            {transfer.note ? ` · ${transfer.note}` : ''}
          </p>
          <StockTransferReceive
            key={`receive:${transfer.id}:${transfer.updatedAt}`}
            transfer={transfer}
            pending={pending}
            onReceive={(items) =>
              actions.run(() => receive({ data: { id: transfer.id, items } }))
            }
          />
        </>
      ) : (
        <>
          {closable && (
            <div>
              <Button disabled={pending} onClick={() => actions.ask('close')}>
                {closeT('button')}
              </Button>
            </div>
          )}
          <StockTransferView
            transfer={transfer}
            locationName={locationName}
            showCosts={showCosts}
          />
        </>
      )}
      <ConfirmDialog
        open={confirm === 'ship'}
        onOpenChange={(open) => !open && actions.close()}
        title={t('shipTitle', { number: transfer.number })}
        description={t('shipDescription')}
        confirmLabel={t('ship')}
        destructive={false}
        pending={pending}
        onConfirm={() =>
          void actions.run(() => ship({ data: { id: transfer.id } }))
        }
      />
      <ConfirmDialog
        open={confirm === 'cancel'}
        onOpenChange={(open) => !open && actions.close()}
        title={t('cancelTitle', { number: transfer.number })}
        description={t('cancelDescription')}
        confirmLabel={t('cancel')}
        pending={pending}
        onConfirm={() =>
          void actions.run(() => cancel({ data: { id: transfer.id } }))
        }
      />
      <StockTransferClose
        open={confirm === 'close'}
        onOpenChange={(open) => !open && actions.close()}
        number={transfer.number}
        pending={pending}
        onConfirm={(note) =>
          void actions.run(() => close({ data: { id: transfer.id, note } }))
        }
      />
    </div>
  );
}
