import { useState } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { ProductForm, type ProductFormValues } from '#/components/product-form';
import type { ApiError } from '#/server/failure';
import { createProduct } from '#/server/products.functions';

export const Route = createFileRoute('/_app/_authed/products/new')({
  component: NewProduct,
});

function NewProduct() {
  const t = useTranslations('products.create');
  const router = useRouter();
  const queryClient = useQueryClient();
  const create = useServerFn(createProduct);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(values: ProductFormValues) {
    setPending(true);
    setError(null);
    try {
      const result = await create({
        data: {
          name: values.name,
          slug: values.slug,
          description: values.description || undefined,
          status: values.status,
          sku: values.sku,
          price: values.price,
        },
      });
      if (result.ok) {
        await queryClient.invalidateQueries({ queryKey: ['products'] });
        await router.navigate({
          to: '/products/$id',
          params: { id: result.product.id },
        });
      } else {
        setError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      <ProductForm
        submitLabel={t('submit')}
        error={error}
        pending={pending}
        onSubmit={onSubmit}
      />
    </div>
  );
}
