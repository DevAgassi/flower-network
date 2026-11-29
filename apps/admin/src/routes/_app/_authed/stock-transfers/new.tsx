import { useState } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { DocumentError } from '#/components/documents/document-error';
import {
  StockTransferForm,
  type TransferFormValues,
} from '#/components/stock-transfer-form';
import { requirePermission } from '#/lib/require-permission';
import { accessibleLocations } from '#/locations/accessible';
import type { ApiError } from '#/server/failure';
import { listLocations } from '#/server/locations.functions';
import { createStockTransfer } from '#/server/stock-transfers.functions';

export const Route = createFileRoute('/_app/_authed/stock-transfers/new')({
  beforeLoad: ({ context }) => requirePermission(context, 'inventory:transfer'),
  loader: () => listLocations({ data: { includeArchived: true } }),
  component: NewStockTransfer,
});

function NewStockTransfer() {
  const locations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('stockTransfers.create');
  const rejected = useTranslations('stockTransfers.errors')('rejected');
  const router = useRouter();
  const create = useServerFn(createStockTransfer);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(values: TransferFormValues) {
    setPending(true);
    setError(null);
    try {
      const result = await create({
        data: {
          fromLocationId: values.fromLocationId,
          toLocationId: values.toLocationId,
          // Optional on create: omitted rather than null.
          note: values.note ?? undefined,
          items: values.items,
        },
      });
      if (result.ok) {
        await router.invalidate();
        await router.navigate({
          to: '/stock-transfers/$id',
          params: { id: result.transfer.id },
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
      <StockTransferForm
        senders={accessibleLocations(locations, me.locations)}
        allLocations={locations}
        submitLabel={t('submit')}
        pending={pending}
        onSubmit={onSubmit}
      />
    </div>
  );
}
