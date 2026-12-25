import { useState } from 'react';
import {
  Link,
  createFileRoute,
  notFound,
  useRouter,
} from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { ProductForm, type ProductFormValues } from '#/components/product-form';
import { ProductComposition } from '#/components/product-composition';
import { ProductPhotos } from '#/components/product-photos';
import { ProductOptionTypes } from '#/components/product-option-types';
import { ProductTaxons } from '#/components/product-taxons';
import { ProductVariants } from '#/components/product-variants';
import { StorefrontLink } from '#/components/storefront-link';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card';
import type { ApiError } from '#/server/failure';
import {
  deleteProduct,
  getProduct,
  updateProduct,
} from '#/server/products.functions';
import { listOptionTypes } from '#/server/option-types.functions';
import { getStorefrontUrl } from '#/server/storefront.functions';
import { listCategoryTrees } from '#/server/taxonomies.functions';

export const Route = createFileRoute('/_app/_authed/products/$id')({
  loader: async ({ params }) => {
    const [product, trees, optionTypes, storefrontUrl] = await Promise.all([
      getProduct({ data: { id: params.id } }),
      listCategoryTrees(),
      listOptionTypes(),
      getStorefrontUrl(),
    ]);
    if (!product) throw notFound();
    return { product, trees, optionTypes, storefrontUrl };
  },
  component: ProductDetail,
});

function ProductDetail() {
  const { product, trees, optionTypes, storefrontUrl } = Route.useLoaderData();
  const t = useTranslations('products.detail');
  const common = useTranslations('common');
  const router = useRouter();
  const queryClient = useQueryClient();
  const update = useServerFn(updateProduct);
  const remove = useServerFn(deleteProduct);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  /** Reload the product and forget cached list pages: the list shows names, SKUs and counts. */
  async function onChanged() {
    await queryClient.invalidateQueries({ queryKey: ['products'] });
    await router.invalidate();
  }

  async function onSubmit(values: ProductFormValues) {
    setSaved(false);
    setPending(true);
    setError(null);
    try {
      const result = await update({
        data: {
          id: product.id,
          name: values.name,
          slug: values.slug,
          // An emptied description clears it.
          description: values.description === '' ? null : values.description,
          status: values.status,
        },
      });
      if (result.ok) {
        setSaved(true);
        await onChanged();
      } else {
        setError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  async function onDelete() {
    setPending(true);
    setError(null);
    try {
      const result = await remove({ data: { id: product.id } });
      if (result.ok) {
        setConfirmDelete(false);
        await queryClient.invalidateQueries({ queryKey: ['products'] });
        await router.navigate({ to: '/products' });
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
          <Link to="/products">{common('back')}</Link>
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h1 className="text-2xl font-semibold">{product.name}</h1>
          <StorefrontLink product={product} storefrontUrl={storefrontUrl} />
        </div>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t('details')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {/* key: a saved or reloaded product starts the form from the server's values */}
          <ProductForm
            key={`${product.id}:${product.updatedAt}`}
            product={product}
            submitLabel={common('save')}
            error={confirmDelete ? null : error}
            pending={pending}
            onSubmit={onSubmit}
          />
          {saved && !error && (
            <Alert className="max-w-xl" role="status">
              <AlertDescription>{t('saved')}</AlertDescription>
            </Alert>
          )}
          <div>
            <Button
              variant="outline"
              onClick={() => {
                setError(null);
                setConfirmDelete(true);
              }}
            >
              {t('delete')}
            </Button>
          </div>
        </CardContent>
      </Card>
      <ProductOptionTypes
        // Sibling keys must differ: React warns on duplicates.
        key={`option-types:${product.id}`}
        product={product}
        optionTypes={optionTypes}
        onChanged={onChanged}
      />
      <ProductVariants
        product={product}
        optionTypes={optionTypes}
        onChanged={onChanged}
      />
      <ProductPhotos
        key={`photos:${product.id}`}
        product={product}
        onChanged={onChanged}
      />
      <ProductComposition
        // A changed set of sellable variants starts the card afresh: its state
        // belongs to the variant that was selected.
        key={`composition:${product.id}:${product.sellableVariantIds.join()}`}
        product={product}
        onChanged={onChanged}
      />
      <ProductTaxons
        key={`taxons:${product.id}`}
        product={product}
        trees={trees}
        onChanged={onChanged}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('deleteTitle')}
        description={t('deleteDescription', { name: product.name })}
        confirmLabel={t('delete')}
        pending={pending}
        error={error}
        onConfirm={onDelete}
      />
    </div>
  );
}
