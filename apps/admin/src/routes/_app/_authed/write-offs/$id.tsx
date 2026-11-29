import { Link, createFileRoute, notFound } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { DocumentError } from '#/components/documents/document-error';
import { DocumentStatusBadge } from '#/components/documents/document-status-badge';
import { Button } from '#/components/ui/button';
import {
  type WriteOffFormValues,
  WriteOffForm,
} from '#/components/write-off-form';
import { WriteOffView } from '#/components/write-off-view';
import { cachedBatchDates } from '#/documents/open-batches';
import { useDocumentActions } from '#/documents/use-document-actions';
import { accessibleLocations, canAccessLocation } from '#/locations/accessible';
import { listLocations } from '#/server/locations.functions';
import {
  cancelWriteOff,
  getWriteOff,
  postWriteOff,
  updateWriteOff,
} from '#/server/write-offs.functions';
import { summarizeWriteOff } from '#/stock/write-offs';

export const Route = createFileRoute('/_app/_authed/write-offs/$id')({
  loader: async ({ params }) => {
    // Archived locations too: a write-off may name one.
    const [writeOff, locations] = await Promise.all([
      getWriteOff({ data: { id: params.id } }),
      listLocations({ data: { includeArchived: true } }),
    ]);
    if (!writeOff) throw notFound();
    return { writeOff, locations };
  },
  component: WriteOffDetail,
});

type Action = 'post' | 'cancel';

function WriteOffDetail() {
  const { writeOff, locations } = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('writeOffs.detail');
  const rejected = useTranslations('writeOffs.errors')('rejected');
  const common = useTranslations('common');
  const queryClient = useQueryClient();
  const update = useServerFn(updateWriteOff);
  const post = useServerFn(postWriteOff);
  const cancel = useServerFn(cancelWriteOff);
  const actions = useDocumentActions<Action, WriteOffFormValues>({
    // The whole document: `items` replaces the lines, `null` clears the note.
    save: (values) => update({ data: { id: writeOff.id, ...values } }),
    actions: {
      post: () => post({ data: { id: writeOff.id } }),
      cancel: () => cancel({ data: { id: writeOff.id } }),
    },
  });
  const { pending, error, shortages, saved, confirm } = actions;

  const editable =
    writeOff.status === 'draft' &&
    me.permissions.includes('inventory:write_off') &&
    canAccessLocation(me.locations, writeOff.locationId);
  const showCosts = me.permissions.includes('inventory:costs');
  const locationName =
    locations.find((location) => location.id === writeOff.locationId)?.name ??
    writeOff.locationId.slice(0, 8);
  // From the saved lines: Post is only enabled while the form has no unsaved changes.
  const summary = summarizeWriteOff(writeOff.items);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/write-offs">{common('back')}</Link>
        </Button>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">{writeOff.number}</h1>
          <DocumentStatusBadge status={writeOff.status} />
        </div>
      </div>
      <DocumentError
        error={error}
        shortages={shortages}
        lines={writeOff.items}
        batchDates={
          shortages.length > 0
            ? cachedBatchDates(queryClient, writeOff.locationId)
            : undefined
        }
        rejectedMessage={rejected}
      />
      {saved && !error && (
        <p role="status" className="text-sm">
          {t('saved')}
        </p>
      )}
      {editable ? (
        // key: a saved or reloaded draft starts the form from the server's values
        <WriteOffForm
          key={`form:${writeOff.id}:${writeOff.updatedAt}`}
          writeOff={writeOff}
          locations={accessibleLocations(locations, me.locations)}
          allLocations={locations}
          showCosts={showCosts}
          submitLabel={common('save')}
          pending={pending}
          onSubmit={actions.save}
          actions={({ dirty }) => (
            <>
              <Button
                type="button"
                disabled={pending || dirty}
                onClick={() => actions.ask('post')}
              >
                {t('post')}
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
                  {t('saveBeforePost')}
                </span>
              )}
            </>
          )}
        />
      ) : (
        <WriteOffView
          writeOff={writeOff}
          locationName={locationName}
          showCosts={showCosts}
        />
      )}
      <ConfirmDialog
        open={confirm === 'post'}
        onOpenChange={(open) => !open && actions.close()}
        title={t('postTitle', { number: writeOff.number })}
        description={t('postDescription', {
          pieces: summary.pieces,
          lines: summary.lines,
          location: locationName,
        })}
        confirmLabel={t('post')}
        destructive={false}
        pending={pending}
        onConfirm={() => void actions.run('post')}
      />
      <ConfirmDialog
        open={confirm === 'cancel'}
        onOpenChange={(open) => !open && actions.close()}
        title={t('cancelTitle', { number: writeOff.number })}
        description={t('cancelDescription')}
        confirmLabel={t('cancel')}
        pending={pending}
        onConfirm={() => void actions.run('cancel')}
      />
    </div>
  );
}
