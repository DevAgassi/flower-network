import { useState } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { PromotionForm } from '#/components/promotion-form';
import type { ApiError } from '#/server/failure';
import { listLocations } from '#/server/locations.functions';
import { createPromotion } from '#/server/promotions.functions';
import { listCategoryTrees } from '#/server/taxonomies.functions';

export const Route = createFileRoute('/_app/_authed/promotions/new')({
  loader: async () => {
    const [locations, trees] = await Promise.all([
      listLocations({ data: { includeArchived: false } }),
      listCategoryTrees(),
    ]);
    return { locations, trees };
  },
  component: NewPromotion,
});

function NewPromotion() {
  const { locations, trees } = Route.useLoaderData();
  const t = useTranslations('promotions.create');
  const router = useRouter();
  const create = useServerFn(createPromotion);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      <PromotionForm
        locations={locations}
        trees={trees}
        productNames={[]}
        submitLabel={t('submit')}
        error={error}
        pending={pending}
        onSubmit={async (body) => {
          setPending(true);
          setError(null);
          try {
            const result = await create({ data: body });
            if (result.ok) {
              await router.invalidate();
              await router.navigate({
                to: '/promotions/$id',
                params: { id: result.promotion.id },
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
