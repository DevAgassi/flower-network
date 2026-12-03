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
import { DeliveryScheduleEditor } from '#/components/delivery-schedule-editor';
import { DeliverySlotsList } from '#/components/delivery-slots-list';
import { DeliveryZonesEditor } from '#/components/delivery-zones-editor';
import {
  LocationForm,
  type LocationFormValues,
} from '#/components/location-form';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
import type { ApiError } from '#/server/failure';
import {
  getDeliverySchedule,
  getDeliverySlots,
  getDeliveryZones,
  getLocation,
  updateLocation,
} from '#/server/locations.functions';

export const Route = createFileRoute('/_app/_authed/locations/$id')({
  loader: async ({ params }) => {
    const location = await getLocation({ data: { id: params.id } });
    if (!location) throw notFound();
    // Only stores deliver; a warehouse has no zones.
    const store = location.kind === 'store';
    const [zones, schedule, slots] = store
      ? await Promise.all([
          getDeliveryZones({ data: { id: params.id } }),
          getDeliverySchedule({ data: { id: params.id } }),
          getDeliverySlots({ data: { id: params.id } }),
        ])
      : [null, null, null];
    return {
      location,
      zones: zones?.zones ?? null,
      schedule: schedule?.windows ?? null,
      slots: slots?.slots ?? null,
    };
  },
  component: LocationDetail,
});

function LocationDetail() {
  const { location, zones, schedule, slots } = Route.useLoaderData();
  const t = useTranslations('locations.detail');
  const common = useTranslations('common');
  const statuses = useTranslations('locations.statuses');
  const router = useRouter();
  const update = useServerFn(updateLocation);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const archived = location.status === 'archived';

  async function onSubmit(values: LocationFormValues) {
    setSaved(false);
    setPending(true);
    setError(null);
    try {
      // `null` clears coordinates and phone.
      const result = await update({ data: { id: location.id, ...values } });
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

  async function setStatus(status: 'active' | 'archived') {
    setSaved(false);
    setPending(true);
    setError(null);
    try {
      const result = await update({ data: { id: location.id, status } });
      if (result.ok) {
        setConfirmArchive(false);
        await router.invalidate();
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
        <Button asChild variant="link" className="px-0">
          <Link to="/locations">{common('back')}</Link>
        </Button>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">{location.name}</h1>
          <Badge variant={archived ? 'outline' : 'secondary'}>
            {statuses(location.status)}
          </Badge>
        </div>
      </div>
      {archived && (
        <Alert className="max-w-xl">
          <AlertDescription>{t('archivedNote')}</AlertDescription>
        </Alert>
      )}
      {/* key: a saved or reloaded location starts the form from the server's values */}
      <LocationForm
        key={`${location.id}:${location.updatedAt}`}
        location={location}
        submitLabel={common('save')}
        error={confirmArchive ? null : error}
        pending={pending}
        onSubmit={onSubmit}
      />
      {saved && !error && (
        <Alert className="max-w-xl" role="status">
          <AlertDescription>{t('saved')}</AlertDescription>
        </Alert>
      )}
      <div>
        {archived ? (
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => void setStatus('active')}
          >
            {t('restore')}
          </Button>
        ) : (
          <Button
            variant="outline"
            onClick={() => {
              setError(null);
              setConfirmArchive(true);
            }}
          >
            {t('archive')}
          </Button>
        )}
      </div>
      {zones && (
        <DeliveryZonesEditor
          key={zones.map((z) => z.id).join(',')}
          locationId={location.id}
          zones={zones}
        />
      )}
      {schedule && (
        <DeliveryScheduleEditor
          key={schedule.map((w) => w.id).join(',')}
          locationId={location.id}
          windows={schedule}
        />
      )}
      {slots && schedule && schedule.length > 0 && (
        <DeliverySlotsList
          key={schedule.map((w) => w.id).join(',')}
          locationId={location.id}
          slots={slots}
        />
      )}
      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={setConfirmArchive}
        title={t('archiveTitle')}
        description={t('archiveDescription', { name: location.name })}
        confirmLabel={t('archive')}
        pending={pending}
        error={error}
        onConfirm={() => void setStatus('archived')}
      />
    </div>
  );
}
