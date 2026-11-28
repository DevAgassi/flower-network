import { type FormEvent, useState } from 'react';
import { useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { NameSlugFields } from '#/components/name-slug-fields';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select';
import { Textarea } from '#/components/ui/textarea';
import type { ApiError } from '#/server/failure';
import type { Product } from '#/server/products.functions';

export const PRODUCT_STATUSES = ['draft', 'active'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export interface ProductFormValues {
  name: string;
  slug: string;
  description: string;
  status: ProductStatus;
  /** SKU of the master variant; only asked on create. */
  sku: string;
}

interface ProductFormProps {
  /** Existing product (edit) or nothing (create: slug follows the name, master SKU is asked). */
  product?: Product;
  submitLabel: string;
  error: ApiError | null;
  pending: boolean;
  onSubmit: (values: ProductFormValues) => void;
}

/** Fields shared by "add product" and "edit product". Values stay as typed when a save fails. */
export function ProductForm({
  product,
  submitLabel,
  error,
  pending,
  onSubmit,
}: ProductFormProps) {
  const t = useTranslations('products.form');
  const statuses = useTranslations('products.statuses');
  const [values, setValues] = useState<ProductFormValues>({
    name: product?.name ?? '',
    slug: product?.slug ?? '',
    description: product?.description ?? '',
    status: product?.status ?? 'draft',
    sku: '',
  });

  function patch(next: Partial<ProductFormValues>) {
    setValues((current) => ({ ...current, ...next }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit({
      ...values,
      name: values.name.trim(),
      slug: values.slug.trim(),
      description: values.description.trim(),
      sku: values.sku.trim(),
    });
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-4">
      <FormError error={error} />
      <NameSlugFields
        idPrefix="product"
        name={values.name}
        slug={values.slug}
        maxName={200}
        maxSlug={200}
        autoSlug={product === undefined}
        onChange={patch}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor="product-description">{t('description')}</Label>
        <Textarea
          id="product-description"
          value={values.description}
          maxLength={10_000}
          rows={4}
          onChange={(event) => patch({ description: event.target.value })}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="product-status">{t('status')}</Label>
        <Select
          value={values.status}
          onValueChange={(status) => patch({ status: status as ProductStatus })}
        >
          <SelectTrigger id="product-status" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PRODUCT_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {statuses(status)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-muted-foreground text-sm">{t('statusHint')}</p>
      </div>
      {!product && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="product-sku">{t('sku')}</Label>
          <Input
            id="product-sku"
            value={values.sku}
            maxLength={64}
            required
            pattern="[A-Za-z0-9][A-Za-z0-9._\-]*"
            title={t('skuHint')}
            onChange={(event) => patch({ sku: event.target.value })}
          />
          <p className="text-muted-foreground text-sm">{t('skuHint')}</p>
        </div>
      )}
      <div>
        <Button type="submit" disabled={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
