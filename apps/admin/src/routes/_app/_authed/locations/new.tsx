import { useState } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import {
  LocationForm,
  type LocationFormValues,
} from '#/components/location-form';
import type { ApiError } from '#/server/failure';
import { createLocation } from '#/server/locations.functions';

export const Route = createFileRoute('/_app/_authed/locations/new')({
  component: NewLocation,
});

function NewLocation() {
  const t = useTranslations('locations.create');
  const router = useRouter();
  const create = useServerFn(createLocation);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(values: LocationFormValues) {
    setPending(true);
    setError(null);
    try {
      const result = await create({
        data: {
          name: values.name,
          kind: values.kind,
          address: values.address,
          // Optional on create: omitted rather than null.
          latitude: values.latitude ?? undefined,
          longitude: values.longitude ?? undefined,
          phone: values.phone ?? undefined,
          pickupHoldHours: values.pickupHoldHours,
          hours: values.hours,
        },
      });
      if (result.ok) {
        await router.invalidate();
        await router.navigate({
          to: '/locations/$id',
          params: { id: result.location.id },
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
      <LocationForm
        submitLabel={t('submit')}
        error={error}
        pending={pending}
        onSubmit={onSubmit}
      />
    </div>
  );
}
