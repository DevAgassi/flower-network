import { useState } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { DocumentError } from '#/components/documents/document-error';
import {
  GoodsReceiptForm,
  type ReceiptFormValues,
} from '#/components/goods-receipt-form';
import { requirePermission } from '#/lib/require-permission';
import { accessibleLocations } from '#/locations/accessible';
import type { ApiError } from '#/server/failure';
import { createGoodsReceipt } from '#/server/goods-receipts.functions';
import { listLocations } from '#/server/locations.functions';

export const Route = createFileRoute('/_app/_authed/goods-receipts/new')({
  beforeLoad: ({ context }) => requirePermission(context, 'procurement:manage'),
  loader: () => listLocations({ data: { includeArchived: false } }),
  component: NewGoodsReceipt,
});

function NewGoodsReceipt() {
  const locations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('goodsReceipts.create');
  const rejected = useTranslations('goodsReceipts.errors')('rejected');
  const router = useRouter();
  const create = useServerFn(createGoodsReceipt);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(values: ReceiptFormValues) {
    setPending(true);
    setError(null);
    try {
      const result = await create({
        data: {
          supplierId: values.supplierId,
          locationId: values.locationId,
          // Optional on create: omitted rather than null.
          supplierDocument: values.supplierDocument ?? undefined,
          receivedAt: values.receivedAt ?? undefined,
          note: values.note ?? undefined,
          items: values.items,
        },
      });
      if (result.ok) {
        await router.invalidate();
        await router.navigate({
          to: '/goods-receipts/$id',
          params: { id: result.receipt.id },
        });
      } else {
        setError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      <DocumentError error={error} rejectedMessage={rejected} />
      <GoodsReceiptForm
        locations={accessibleLocations(locations, me.locations)}
        submitLabel={t('submit')}
        pending={pending}
        onSubmit={onSubmit}
      />
    </div>
  );
}
