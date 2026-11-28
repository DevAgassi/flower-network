import { useState } from 'react';
import {
  Link,
  createFileRoute,
  notFound,
  useRouter,
} from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { subtreeIds } from '#/catalog/tree';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { TaxonDialog } from '#/components/taxon-dialog';
import { Button } from '#/components/ui/button';
import type { ApiError } from '#/server/failure';
import {
  type Taxon,
  deleteTaxon,
  listTaxonomies,
  listTaxons,
} from '#/server/taxonomies.functions';

export const Route = createFileRoute('/_app/_authed/taxonomies/$id')({
  loader: async ({ params }) => {
    // The API has no "get one taxonomy": it comes from the list.
    const [taxonomies, taxons] = await Promise.all([
      listTaxonomies(),
      listTaxons({ data: { taxonomyId: params.id } }),
    ]);
    const taxonomy = taxonomies.find(({ id }) => id === params.id);
    if (!taxonomy || !taxons) throw notFound();
    return { taxonomy, taxons };
  },
  component: TaxonomyDetail,
});

type Editing = { taxon?: Taxon; parentId?: string };

function TaxonomyDetail() {
  const { taxonomy, taxons } = Route.useLoaderData();
  const t = useTranslations('categories.detail');
  const common = useTranslations('common');
  const router = useRouter();
  const remove = useServerFn(deleteTaxon);
  // The target outlives `open`, so the dialog keeps its title while it animates out.
  const [editing, setEditing] = useState<Editing>({});
  const [dialogOpen, setDialogOpen] = useState(false);
  const openDialog = (target: Editing) => {
    setEditing(target);
    setDialogOpen(true);
  };
  const [toDelete, setToDelete] = useState<Taxon | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function onDelete() {
    if (!toDelete) return;
    setPending(true);
    setError(null);
    try {
      const result = await remove({ data: { id: toDelete.id } });
      if (result.ok) {
        setToDelete(null);
        await router.invalidate();
      } else {
        setError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/taxonomies">{common('back')}</Link>
        </Button>
        <h1 className="text-2xl font-semibold">{taxonomy.name}</h1>
      </div>
      <div>
        <Button onClick={() => openDialog({})}>{t('addTopLevel')}</Button>
      </div>
      {taxons.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-md border">
          {taxons.map((taxon) => (
            <li
              key={taxon.id}
              className="flex items-center justify-between gap-4 py-2 pr-3"
              // Depth-first order from the API; the indent shows the nesting.
              style={{ paddingLeft: `${0.75 + (taxon.depth - 1) * 1.5}rem` }}
            >
              <div className="min-w-0">
                <span className="font-medium">{taxon.name}</span>
                <span className="text-muted-foreground ml-2 text-sm">
                  {taxon.slug}
                </span>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openDialog({ parentId: taxon.id })}
                >
                  {t('addChild')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openDialog({ taxon })}
                >
                  {common('edit')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setError(null);
                    setToDelete(taxon);
                  }}
                >
                  {common('delete')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <TaxonDialog
        open={dialogOpen}
        taxonomyId={taxonomy.id}
        taxons={taxons}
        taxon={editing.taxon}
        parentId={editing.parentId}
        onClose={() => setDialogOpen(false)}
        onSaved={() => router.invalidate()}
      />
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(isOpen) => !isOpen && setToDelete(null)}
        title={t('deleteTitle')}
        description={t('deleteDescription', {
          name: toDelete?.name ?? '',
          count: toDelete ? subtreeIds(taxons, toDelete.id).length - 1 : 0,
        })}
        confirmLabel={common('delete')}
        pending={pending}
        error={error}
        onConfirm={onDelete}
      />
    </div>
  );
}
