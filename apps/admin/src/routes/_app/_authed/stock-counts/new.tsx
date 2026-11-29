import { useState } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { DocumentError } from '#/components/documents/document-error';
import {
  type CountFormValues,
  StockCountForm,
} from '#/components/stock-count-form';
import { requirePermission } from '#/lib/require-permission';
import { accessibleLocations } from '#/locations/accessible';
import type { ApiError } from '#/server/failure';
import { listLocations } from '#/server/locations.functions';
import { createStockCount } from '#/server/stock-counts.functions';

export const Route = createFileRoute('/_app/_authed/stock-counts/new')({
  beforeLoad: ({ context }) => requirePermission(context, 'inventory:count'),
  loader: () => listLocations({ data: { includeArchived: false } }),
  component: NewStockCount,
});

function NewStockCount() {
  const locations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('stockCounts.create');
  const rejected = useTranslations('stockCounts.errors')('rejected');
  const router = useRouter();
  const create = useServerFn(createStockCount);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(values: CountFormValues) {
    setPending(true);
    setError(null);
    try {
      const result = await create({
        data: {
          locationId: values.locationId,
          // Optional on create: omitted rather than null.
          note: values.note ?? undefined,
          items: values.items,
        },
      });
      if (result.ok) {
        await router.invalidate();
        await router.navigate({
          to: '/stock-counts/$id',
          params: { id: result.count.id },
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
      <StockCountForm
        locations={accessibleLocations(locations, me.locations)}
        submitLabel={t('submit')}
        pending={pending}
        onSubmit={onSubmit}
      />
    </div>
  );
}
