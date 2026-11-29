import { useState } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { SupplierForm } from '#/components/supplier-form';
import { requirePermission } from '#/lib/require-permission';
import type { ApiError } from '#/server/failure';
import { createSupplier } from '#/server/suppliers.functions';
import { toCreateBody } from '#/suppliers/payload';

export const Route = createFileRoute('/_app/_authed/suppliers/new')({
  beforeLoad: ({ context }) => requirePermission(context, 'procurement:manage'),
  component: NewSupplier,
});

function NewSupplier() {
  const t = useTranslations('suppliers.create');
  const router = useRouter();
  const create = useServerFn(createSupplier);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      <SupplierForm
        submitLabel={t('submit')}
        error={error}
        pending={pending}
        onSubmit={async (fields) => {
          setPending(true);
          setError(null);
          try {
            const result = await create({ data: toCreateBody(fields) });
            if (result.ok) {
              await router.invalidate();
              await router.navigate({
                to: '/suppliers/$id',
                params: { id: result.supplier.id },
              });
            } else {
              setError(result.error);
            }
          } finally {
            setPending(false);
          }
        }}
      />
    </div>
  );
}
