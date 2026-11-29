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
import { SupplierForm } from '#/components/supplier-form';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
import type { ApiError } from '#/server/failure';
import { getSupplier, updateSupplier } from '#/server/suppliers.functions';
import { toChanges } from '#/suppliers/payload';

export const Route = createFileRoute('/_app/_authed/suppliers/$id')({
  loader: async ({ params }) => {
    const supplier = await getSupplier({ data: { id: params.id } });
    if (!supplier) throw notFound();
    return supplier;
  },
  component: SupplierDetail,
});

function SupplierDetail() {
  const supplier = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('suppliers.detail');
  const common = useTranslations('common');
  const statuses = useTranslations('suppliers.statuses');
  const router = useRouter();
  const update = useServerFn(updateSupplier);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const archived = supplier.status === 'archived';
  const canManage = me.permissions.includes('procurement:manage');

  async function save(changes: Parameters<typeof update>[0]['data']) {
    setSaved(false);
    setPending(true);
    setError(null);
    try {
      const result = await update({ data: changes });
      if (result.ok) {
        setConfirmArchive(false);
        await router.invalidate();
        return true;
      }
      setError(result.error);
      return false;
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/suppliers">{common('back')}</Link>
        </Button>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">{supplier.name}</h1>
          <Badge variant={archived ? 'outline' : 'secondary'}>
            {statuses(supplier.status)}
          </Badge>
        </div>
      </div>
      {archived && (
        <Alert className="max-w-xl">
          <AlertDescription>{t('archivedNote')}</AlertDescription>
        </Alert>
      )}
      {/* key: a saved or reloaded supplier starts the form from the server's values */}
      <SupplierForm
        key={`form:${supplier.id}:${supplier.updatedAt}`}
        supplier={supplier}
        submitLabel={common('save')}
        error={confirmArchive ? null : error}
        pending={pending}
        readOnly={!canManage}
        isPristine={(fields) =>
          Object.keys(toChanges(fields, supplier)).length === 0
        }
        onSubmit={async (fields) => {
          const ok = await save({
            id: supplier.id,
            ...toChanges(fields, supplier),
          });
          if (ok) setSaved(true);
        }}
      />
      {saved && !error && (
        <Alert className="max-w-xl" role="status">
          <AlertDescription>{t('saved')}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <Link to="/goods-receipts" search={{ supplierId: supplier.id }}>
            {t('receipts')}
          </Link>
        </Button>
        {canManage &&
          (archived ? (
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => void save({ id: supplier.id, status: 'active' })}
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
          ))}
      </div>
      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={setConfirmArchive}
        title={t('archiveTitle')}
        description={t('archiveDescription', { name: supplier.name })}
        confirmLabel={t('archive')}
        pending={pending}
        error={error}
        onConfirm={() => void save({ id: supplier.id, status: 'archived' })}
      />
    </div>
  );
}
