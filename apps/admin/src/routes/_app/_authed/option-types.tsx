import { useState } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import {
  OptionDialog,
  type OptionTarget,
} from '#/components/option-type-dialog';
import { RouteNotFound } from '#/components/route-not-found';
import { Button } from '#/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { requirePermission } from '#/lib/require-permission';
import type { ApiError } from '#/server/failure';
import {
  type OptionType,
  type OptionValue,
  deleteOptionType,
  deleteOptionValue,
  listOptionTypes,
} from '#/server/option-types.functions';

// The page needs catalog:manage; without it the "no access" page replaces the content at the same URL.
export const Route = createFileRoute('/_app/_authed/option-types')({
  beforeLoad: ({ context }) => requirePermission(context, 'catalog:manage'),
  loader: () => listOptionTypes(),
  notFoundComponent: RouteNotFound,
  component: OptionTypes,
});

type ToDelete =
  | { kind: 'type'; optionType: OptionType }
  | { kind: 'value'; optionValue: OptionValue };

function OptionTypes() {
  const optionTypes = Route.useLoaderData();
  const t = useTranslations('options');
  const common = useTranslations('common');
  const router = useRouter();
  const removeType = useServerFn(deleteOptionType);
  const removeValue = useServerFn(deleteOptionValue);
  // The target outlives `open`, so the dialog keeps its title while it animates out.
  const [editing, setEditing] = useState<OptionTarget>({ kind: 'type' });
  const [dialogOpen, setDialogOpen] = useState(false);
  const openDialog = (target: OptionTarget) => {
    setEditing(target);
    setDialogOpen(true);
  };
  const [toDelete, setToDelete] = useState<ToDelete | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function onDelete() {
    if (!toDelete) return;
    setPending(true);
    setError(null);
    try {
      const result =
        toDelete.kind === 'type'
          ? await removeType({ data: { id: toDelete.optionType.id } })
          : await removeValue({ data: { id: toDelete.optionValue.id } });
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

  function askDelete(target: ToDelete) {
    setError(null);
    setToDelete(target);
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <Button onClick={() => openDialog({ kind: 'type' })}>{t('add')}</Button>
      </div>
      {optionTypes.length === 0 && (
        <p className="text-muted-foreground">{t('empty')}</p>
      )}
      {optionTypes.map((optionType) => (
        <Card key={optionType.id}>
          <CardHeader className="flex flex-row items-center justify-between gap-4">
            <CardTitle>
              {optionType.name}{' '}
              <span className="text-muted-foreground text-sm font-normal">
                {optionType.slug} · {optionType.position}
              </span>
            </CardTitle>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => openDialog({ kind: 'type', optionType })}
              >
                {common('edit')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => askDelete({ kind: 'type', optionType })}
              >
                {common('delete')}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {optionType.values.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t('noValues')}</p>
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
                  {optionType.values.map((optionValue) => (
                    <TableRow key={optionValue.id}>
                      <TableCell className="font-medium">
                        {optionValue.name}
                      </TableCell>
                      <TableCell>{optionValue.slug}</TableCell>
                      <TableCell>{optionValue.position}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              openDialog({
                                kind: 'value',
                                optionType,
                                optionValue,
                              })
                            }
                          >
                            {common('edit')}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              askDelete({ kind: 'value', optionValue })
                            }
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
            <div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => openDialog({ kind: 'value', optionType })}
              >
                {t('addValue')}
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}
      <OptionDialog
        open={dialogOpen}
        target={editing}
        onClose={() => setDialogOpen(false)}
        onSaved={() => router.invalidate()}
      />
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(isOpen) => !isOpen && setToDelete(null)}
        title={
          toDelete?.kind === 'value' ? t('deleteValueTitle') : t('deleteTitle')
        }
        description={
          toDelete?.kind === 'value'
            ? t('deleteValueDescription', { name: toDelete.optionValue.name })
            : t('deleteDescription', {
                name: toDelete?.optionType.name ?? '',
              })
        }
        confirmLabel={common('delete')}
        pending={pending}
        error={error}
        onConfirm={onDelete}
      />
    </div>
  );
}
