import { useState } from 'react';
import {
  Link,
  createFileRoute,
  notFound,
  useRouter,
} from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useNow, useTranslations } from 'use-intl';
import { PromotionCodes } from '#/components/promotion-codes';
import { PromotionForm } from '#/components/promotion-form';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
import { promotionStatus } from '#/promotions/status';
import type { ApiError } from '#/server/failure';
import { listLocations } from '#/server/locations.functions';
import {
  getProductsByIds,
  getPromotion,
  updatePromotion,
} from '#/server/promotions.functions';
import { listCategoryTrees } from '#/server/taxonomies.functions';

export const Route = createFileRoute('/_app/_authed/promotions/$id')({
  loader: async ({ params }) => {
    const promotion = await getPromotion({ data: { id: params.id } });
    if (!promotion) throw notFound();
    const productIds = promotion.rules.flatMap((rule) =>
      rule.type === 'product' ? rule.productIds : [],
    );
    const [locations, trees, productNames] = await Promise.all([
      // Archived stores too: a saved rule may still list one.
      listLocations({ data: { includeArchived: true } }),
      listCategoryTrees(),
      productIds.length > 0
        ? getProductsByIds({ data: { ids: productIds } })
        : Promise.resolve([]),
    ]);
    return { promotion, locations, trees, productNames };
  },
  component: PromotionDetail,
});

function PromotionDetail() {
  const { promotion, locations, trees, productNames } = Route.useLoaderData();
  const t = useTranslations('promotions.detail');
  const common = useTranslations('common');
  const statuses = useTranslations('promotions.statuses');
  const router = useRouter();
  const update = useServerFn(updatePromotion);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  const status = promotionStatus(promotion, useNow());

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/promotions">{common('back')}</Link>
        </Button>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">{promotion.name}</h1>
          <Badge variant={status === 'running' ? 'default' : 'outline'}>
            {statuses(status)}
          </Badge>
        </div>
        <p className="text-muted-foreground text-sm">
          {promotion.usageLimit === null
            ? t('usageUnlimited', { count: promotion.usageCount })
            : t('usage', {
                count: promotion.usageCount,
                limit: promotion.usageLimit,
              })}
        </p>
      </div>
      {/* key: a saved or reloaded promotion starts the form from the server's values */}
      <PromotionForm
        key={`form:${promotion.id}:${promotion.updatedAt}`}
        promotion={promotion}
        locations={locations}
        trees={trees}
        productNames={productNames}
        submitLabel={common('save')}
        error={error}
        pending={pending}
        onSubmit={async (body) => {
          setSaved(false);
          setPending(true);
          setError(null);
          try {
            const result = await update({ data: { id: promotion.id, body } });
            if (result.ok) {
              await router.invalidate();
              setSaved(true);
            } else {
              setError(result.error);
            }
          } finally {
            setPending(false);
          }
        }}
      />
      {saved && !error && (
        <Alert className="max-w-2xl" role="status">
          <AlertDescription>{t('saved')}</AlertDescription>
        </Alert>
      )}
      <div className="max-w-2xl">
        <PromotionCodes promotionId={promotion.id} />
      </div>
    </div>
  );
}
