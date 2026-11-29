import { useState } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { DocumentError } from '#/components/documents/document-error';
import {
  type WriteOffFormValues,
  WriteOffForm,
} from '#/components/write-off-form';
import { requirePermission } from '#/lib/require-permission';
import { accessibleLocations } from '#/locations/accessible';
import type { ApiError } from '#/server/failure';
import { listLocations } from '#/server/locations.functions';
import { createWriteOff } from '#/server/write-offs.functions';

export const Route = createFileRoute('/_app/_authed/write-offs/new')({
  beforeLoad: ({ context }) =>
    requirePermission(context, 'inventory:write_off'),
  loader: () => listLocations({ data: { includeArchived: false } }),
  component: NewWriteOff,
});

function NewWriteOff() {
  const locations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('writeOffs.create');
  const rejected = useTranslations('writeOffs.errors')('rejected');
  const router = useRouter();
  const create = useServerFn(createWriteOff);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(values: WriteOffFormValues) {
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
          to: '/write-offs/$id',
          params: { id: result.writeOff.id },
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
      <WriteOffForm
        locations={accessibleLocations(locations, me.locations)}
        showCosts={me.permissions.includes('inventory:costs')}
        submitLabel={t('submit')}
        pending={pending}
        onSubmit={onSubmit}
      />
    </div>
  );
}
