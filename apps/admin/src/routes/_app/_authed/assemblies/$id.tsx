import { Link, createFileRoute, notFound } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { DocumentError } from '#/components/documents/document-error';
import { DocumentStatusBadge } from '#/components/documents/document-status-badge';
import { Button } from '#/components/ui/button';
import {
  type AssemblyFormValues,
  AssemblyForm,
} from '#/components/assembly-form';
import { AssemblyComponents } from '#/components/assembly-components';
import { AssemblyView } from '#/components/assembly-view';
import { useDocumentActions } from '#/documents/use-document-actions';
import { accessibleLocations, canAccessLocation } from '#/locations/accessible';
import { listLocations } from '#/server/locations.functions';
import {
  cancelAssembly,
  getAssembly,
  postAssembly,
  updateAssembly,
} from '#/server/assemblies.functions';
import { totalBouquets } from '#/stock/assemblies';

export const Route = createFileRoute('/_app/_authed/assemblies/$id')({
  loader: async ({ params }) => {
    // Archived locations too: an assembly may name one.
    const [assembly, locations] = await Promise.all([
      getAssembly({ data: { id: params.id } }),
      listLocations({ data: { includeArchived: true } }),
    ]);
    if (!assembly) throw notFound();
    return { assembly, locations };
  },
  component: AssemblyDetail,
});

type Action = 'post' | 'cancel';

function AssemblyDetail() {
  const { assembly, locations } = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('assemblies.detail');
  const rejected = useTranslations('assemblies.errors')('rejected');
  const common = useTranslations('common');
  const update = useServerFn(updateAssembly);
  const post = useServerFn(postAssembly);
  const cancel = useServerFn(cancelAssembly);
  const actions = useDocumentActions<Action, AssemblyFormValues>({
    // The whole document: `items` replaces the lines, `null` clears the note.
    save: (values) => update({ data: { id: assembly.id, ...values } }),
    actions: {
      post: () => post({ data: { id: assembly.id } }),
      cancel: () => cancel({ data: { id: assembly.id } }),
    },
  });
  const { pending, error, shortages, saved, confirm } = actions;

  const editable =
    assembly.status === 'draft' &&
    me.permissions.includes('inventory:assemble') &&
    canAccessLocation(me.locations, assembly.locationId);
  const showCosts = me.permissions.includes('inventory:costs');
  const locationName =
    locations.find((location) => location.id === assembly.locationId)?.name ??
    assembly.locationId.slice(0, 8);
  // From the saved lines: Post is only enabled while the form has no unsaved changes.
  const bouquets = totalBouquets(assembly.items);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/assemblies">{common('back')}</Link>
        </Button>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">{assembly.number}</h1>
          <DocumentStatusBadge status={assembly.status} />
        </div>
      </div>
      <DocumentError
        error={error}
        shortages={shortages}
        // The short variants of a post are components, named from the preview.
        lines={assembly.items.flatMap((item) => item.components)}
        rejectedMessage={rejected}
      />
      {saved && !error && (
        <p role="status" className="text-sm">
          {t('saved')}
        </p>
      )}
      {editable ? (
        // key: a saved or reloaded draft starts the form from the server's values
        <AssemblyForm
          key={`form:${assembly.id}:${assembly.updatedAt}`}
          assembly={assembly}
          locations={accessibleLocations(locations, me.locations)}
          allLocations={locations}
          submitLabel={common('save')}
          pending={pending}
          onSubmit={actions.save}
          below={({ dirty }) => (
            <AssemblyComponents items={assembly.items} dirty={dirty} />
          )}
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
        <AssemblyView
          assembly={assembly}
          locationName={locationName}
          showCosts={showCosts}
        />
      )}
      <ConfirmDialog
        open={confirm === 'post'}
        onOpenChange={(open) => !open && actions.close()}
        title={t('postTitle', { number: assembly.number })}
        description={t('postDescription', {
          bouquets,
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
        title={t('cancelTitle', { number: assembly.number })}
        description={t('cancelDescription')}
        confirmLabel={t('cancel')}
        pending={pending}
        onConfirm={() => void actions.run('cancel')}
      />
    </div>
  );
}
