import { type FormEvent, useState } from 'react';
import { useTranslations } from 'use-intl';
import { useCurrency } from '#/documents/currency';
import { parsePrice } from '#/documents/money';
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
  /** Selling price of the master in minor units; only on create, undefined when left empty. */
  price?: string;
}

/** Form state: the price stays as typed. */
type FormState = Omit<ProductFormValues, 'price'> & { price: string };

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
  const variants = useTranslations('variants.form');
  const money = useTranslations('documents.money');
  const currency = useCurrency();
  const [priceProblem, setPriceProblem] = useState<
    'invalid' | 'tooLarge' | 'zero' | null
  >(null);
  const [values, setValues] = useState<FormState>({
    name: product?.name ?? '',
    slug: product?.slug ?? '',
    description: product?.description ?? '',
    status: product?.status ?? 'draft',
    sku: '',
    price: '',
  });

  function patch(next: Partial<FormState>) {
    setValues((current) => ({ ...current, ...next }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const price = parsePrice(values.price, currency);
    if (!product && !price.ok) {
      setPriceProblem(price.problem);
      return;
    }
    setPriceProblem(null);
    onSubmit({
      ...values,
      price:
        !product && price.ok && price.amount !== null
          ? price.amount.toString()
          : undefined,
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
      {!product && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="product-price">{t('price', { currency })}</Label>
          <Input
            id="product-price"
            inputMode="decimal"
            value={values.price}
            aria-invalid={priceProblem !== null}
            onChange={(event) => patch({ price: event.target.value })}
          />
          {priceProblem !== null && (
            <p role="alert" className="text-destructive text-sm">
              {priceProblem === 'zero'
                ? variants('priceZero')
                : money(priceProblem)}
            </p>
          )}
          <p className="text-muted-foreground text-sm">{t('priceHint')}</p>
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
