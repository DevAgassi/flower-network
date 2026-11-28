import { useState } from 'react';
import { Link, createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { TaxonomyDialog } from '#/components/taxonomy-dialog';
import { Button } from '#/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import type { ApiError } from '#/server/failure';
import {
  type Taxonomy,
  deleteTaxonomy,
  listTaxonomies,
} from '#/server/taxonomies.functions';

export const Route = createFileRoute('/_app/_authed/taxonomies/')({
  loader: () => listTaxonomies(),
  component: TaxonomyList,
});

type Editing = { taxonomy?: Taxonomy };

function TaxonomyList() {
  const taxonomies = Route.useLoaderData();
  const t = useTranslations('categories');
  const common = useTranslations('common');
  const router = useRouter();
  const remove = useServerFn(deleteTaxonomy);
  // The target outlives `open`, so the dialog keeps its title while it animates out.
  const [editing, setEditing] = useState<Editing>({});
  const [dialogOpen, setDialogOpen] = useState(false);
  const openDialog = (target: Editing) => {
    setEditing(target);
    setDialogOpen(true);
  };
  const [toDelete, setToDelete] = useState<Taxonomy | null>(null);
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
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <Button onClick={() => openDialog({})}>{t('add')}</Button>
      </div>
      {taxonomies.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.name')}</TableHead>
              <TableHead>{t('columns.slug')}</TableHead>
              <TableHead>{t('columns.position')}</TableHead>
              <TableHead className="text-right">
                <span className="sr-only">{t('columns.actions')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {taxonomies.map((taxonomy) => (
              <TableRow key={taxonomy.id}>
                <TableCell className="font-medium">
                  <Link
                    to="/taxonomies/$id"
                    params={{ id: taxonomy.id }}
                    className="underline-offset-4 hover:underline"
                  >
                    {taxonomy.name}
                  </Link>
                </TableCell>
                <TableCell>{taxonomy.slug}</TableCell>
                <TableCell>{taxonomy.position}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openDialog({ taxonomy })}
                    >
                      {common('edit')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setError(null);
                        setToDelete(taxonomy);
                      }}
                    >
                      {common('delete')}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <TaxonomyDialog
        open={dialogOpen}
        taxonomy={editing.taxonomy}
        onClose={() => setDialogOpen(false)}
        onSaved={() => router.invalidate()}
      />
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(isOpen) => !isOpen && setToDelete(null)}
        title={t('deleteTitle')}
        description={t('deleteDescription', { name: toDelete?.name ?? '' })}
        confirmLabel={common('delete')}
        pending={pending}
        error={error}
        onConfirm={onDelete}
      />
    </div>
  );
}
