import { useState } from 'react';
import {
  Link,
  createFileRoute,
  notFound,
  useRouter,
} from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { DocumentError } from '#/components/documents/document-error';
import { DocumentStatusBadge } from '#/components/documents/document-status-badge';
import {
  GoodsReceiptForm,
  type ReceiptFormValues,
} from '#/components/goods-receipt-form';
import { GoodsReceiptView } from '#/components/goods-receipt-view';
import { Button } from '#/components/ui/button';
import { accessibleLocations } from '#/locations/accessible';
import type { ApiError } from '#/server/failure';
import {
  cancelGoodsReceipt,
  getGoodsReceipt,
  postGoodsReceipt,
  updateGoodsReceipt,
} from '#/server/goods-receipts.functions';
import { listLocations } from '#/server/locations.functions';

export const Route = createFileRoute('/_app/_authed/goods-receipts/$id')({
  loader: async ({ params }) => {
    // Archived locations too: a receipt may name one.
    const [receipt, locations] = await Promise.all([
      getGoodsReceipt({ data: { id: params.id } }),
      listLocations({ data: { includeArchived: true } }),
    ]);
    if (!receipt) throw notFound();
    return { receipt, locations };
  },
  component: GoodsReceiptDetail,
});

type Action = 'post' | 'cancel';

function GoodsReceiptDetail() {
  const { receipt, locations } = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('goodsReceipts.detail');
  const rejected = useTranslations('goodsReceipts.errors')('rejected');
  const common = useTranslations('common');
  const router = useRouter();
  const update = useServerFn(updateGoodsReceipt);
  const post = useServerFn(postGoodsReceipt);
  const cancel = useServerFn(cancelGoodsReceipt);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState<Action | null>(null);

  const editable =
    receipt.status === 'draft' && me.permissions.includes('procurement:manage');
  const locationName =
    locations.find((location) => location.id === receipt.locationId)?.name ??
    receipt.locationId.slice(0, 8);

  async function onSubmit(values: ReceiptFormValues) {
    setSaved(false);
    setPending(true);
    setError(null);
    try {
      // The whole document: `items` replaces the lines, `null` clears a field.
      const result = await update({ data: { id: receipt.id, ...values } });
      if (result.ok) {
        setSaved(true);
        await router.invalidate();
      } else {
        setError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  async function run(action: Action) {
    setPending(true);
    setError(null);
    try {
      const result = await (action === 'post' ? post : cancel)({
        data: { id: receipt.id },
      });
      setConfirm(null);
      if (!result.ok) setError(result.error);
      // Also after a 409: reload shows what the document became meanwhile.
      if (result.ok || result.error === 'documentNotDraft') {
        setSaved(false);
        await router.invalidate();
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/goods-receipts">{common('back')}</Link>
        </Button>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">{receipt.number}</h1>
          <DocumentStatusBadge status={receipt.status} />
        </div>
      </div>
      <DocumentError error={error} rejectedMessage={rejected} />
      {saved && !error && (
        <p role="status" className="text-sm">
          {t('saved')}
        </p>
      )}
      {editable ? (
        // key: a saved or reloaded draft starts the form from the server's values
        <GoodsReceiptForm
          key={`form:${receipt.id}:${receipt.updatedAt}`}
          receipt={receipt}
          locations={accessibleLocations(locations, me.locations)}
          allLocations={locations}
          submitLabel={common('save')}
          pending={pending}
          onSubmit={onSubmit}
          actions={({ dirty }) => (
            <>
              <Button
                type="button"
                disabled={pending || dirty}
                onClick={() => {
                  setError(null);
                  setConfirm('post');
                }}
              >
                {t('post')}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setError(null);
                  setConfirm('cancel');
                }}
              >
                {t('cancel')}
              </Button>
              {dirty && (
                <span className="text-muted-foreground text-sm">
                  {t('saveBeforePost')}
                </span>
              )}
            </>
          )}
        />
      ) : (
        <GoodsReceiptView receipt={receipt} locationName={locationName} />
      )}
      <ConfirmDialog
        open={confirm === 'post'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t('postTitle', { number: receipt.number })}
        description={t('postDescription')}
        confirmLabel={t('post')}
        destructive={false}
        pending={pending}
        onConfirm={() => void run('post')}
      />
      <ConfirmDialog
        open={confirm === 'cancel'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t('cancelTitle', { number: receipt.number })}
        description={t('cancelDescription')}
        confirmLabel={t('cancel')}
        pending={pending}
        onConfirm={() => void run('cancel')}
      />
    </div>
  );
}
