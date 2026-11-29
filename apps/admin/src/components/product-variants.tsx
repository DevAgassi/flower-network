import { type FormEvent, useState } from 'react';
import { currencyFractionDigits, minorToDecimal } from '@flower/i18n';
import { useFormatMoney } from '@flower/i18n/react';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { variantOptionLabel } from '#/catalog/option-labels';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { FormError } from '#/components/form-error';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { useCurrency } from '#/documents/currency';
import { parsePrice } from '#/documents/money';
import type { ApiError } from '#/server/failure';
import type { OptionType } from '#/server/option-types.functions';
import {
  type Product,
  type Variant,
  createVariant,
  deleteVariant,
  updateVariant,
} from '#/server/products.functions';

type Editing = { kind: 'add' } | { kind: 'edit'; variant: Variant } | null;

interface ProductVariantsProps {
  product: Product;
  /** All option types; the product's own are picked from them by `product.optionTypeIds`. */
  optionTypes: OptionType[];
  /** Called after any change so the page reloads the product. */
  onChanged: () => Promise<void>;
}

/** Variants block of the product page: sellable marker, add, edit and delete (never the master). */
export function ProductVariants({
  product,
  optionTypes,
  onChanged,
}: ProductVariantsProps) {
  const t = useTranslations('variants');
  const common = useTranslations('common');
  const composition = useTranslations('composition');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const create = useServerFn(createVariant);
  const update = useServerFn(updateVariant);
  const remove = useServerFn(deleteVariant);
  const [editing, setEditing] = useState<Editing>(null);
  const [toDelete, setToDelete] = useState<Variant | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  // The product's option types in its own order.
  const productOptionTypes = product.optionTypeIds.flatMap(
    (id) => optionTypes.find((type) => type.id === id) ?? [],
  );

  const nextPosition = product.variants
    .filter((variant) => !variant.isMaster)
    .reduce((max, variant) => Math.max(max, variant.position + 1), 0);

  function open(next: Editing) {
    setError(null);
    setEditing(next);
  }

  async function onSave(values: {
    sku: string;
    position: number;
    optionValueIds?: string[];
    price?: string | null;
  }) {
    if (!editing) return;
    setPending(true);
    setError(null);
    try {
      const result =
        editing.kind === 'add'
          ? await create({
              data: {
                productId: product.id,
                ...values,
                // A new variant has no price to remove.
                price: values.price ?? undefined,
              },
            })
          : await update({
              data: {
                productId: product.id,
                variantId: editing.variant.id,
                ...values,
              },
            });
      if (result.ok) {
        setEditing(null);
        await onChanged();
      } else {
        setError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  async function onDelete() {
    if (!toDelete) return;
    setPending(true);
    setError(null);
    try {
      const result = await remove({
        data: { productId: product.id, variantId: toDelete.id },
      });
      if (result.ok) {
        setToDelete(null);
        await onChanged();
      } else {
        setError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('masterRule')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.sku')}</TableHead>
              <TableHead>{t('columns.options')}</TableHead>
              <TableHead>{t('columns.position')}</TableHead>
              <TableHead>{t('columns.price')}</TableHead>
              <TableHead>{t('columns.kind')}</TableHead>
              <TableHead className="text-right">
                <span className="sr-only">{t('columns.actions')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {product.variants.map((variant) => (
              <TableRow key={variant.id}>
                <TableCell className="font-medium">{variant.sku}</TableCell>
                <TableCell>
                  {variantOptionLabel(
                    variant.optionValueIds,
                    productOptionTypes,
                  ) || '—'}
                </TableCell>
                <TableCell>{variant.position}</TableCell>
                <TableCell>
                  {!product.sellableVariantIds.includes(variant.id) ? (
                    <span className="text-muted-foreground">
                      {t('notSold')}
                    </span>
                  ) : variant.price === null ? (
                    '—'
                  ) : (
                    formatMoney(variant.price, currency)
                  )}
                </TableCell>
                <TableCell className="flex gap-1">
                  {variant.isMaster && (
                    <Badge variant="outline">{t('master')}</Badge>
                  )}
                  {product.sellableVariantIds.includes(variant.id) && (
                    <Badge variant="secondary">{t('sellable')}</Badge>
                  )}
                  {variant.kitType !== 'none' && (
                    <Badge variant="outline">
                      {composition(`kitBadge.${variant.kitType}`)}
                    </Badge>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => open({ kind: 'edit', variant })}
                    >
                      {common('edit')}
                    </Button>
                    {!variant.isMaster && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setError(null);
                          setToDelete(variant);
                        }}
                      >
                        {common('delete')}
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div>
          <Button variant="outline" onClick={() => open({ kind: 'add' })}>
            {t('add')}
          </Button>
        </div>
      </CardContent>

      <Dialog
        open={editing !== null}
        onOpenChange={(isOpen) => !isOpen && setEditing(null)}
      >
        <DialogContent>
          {editing && (
            <VariantForm
              // A fresh form for every opening: values start from the variant, not from the last edit.
              key={editing.kind === 'edit' ? editing.variant.id : 'add'}
              variant={editing.kind === 'edit' ? editing.variant : undefined}
              // A master of a product with other variants is not sold: no price.
              priced={
                editing.kind === 'add' ||
                product.sellableVariantIds.includes(editing.variant.id)
              }
              optionTypes={productOptionTypes}
              defaultPosition={nextPosition}
              error={error}
              pending={pending}
              onSubmit={onSave}
            />
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(isOpen) => !isOpen && setToDelete(null)}
        title={t('deleteTitle')}
        description={t('deleteDescription', { sku: toDelete?.sku ?? '' })}
        confirmLabel={common('delete')}
        pending={pending}
        error={error}
        onConfirm={onDelete}
      />
    </Card>
  );
}

interface VariantFormProps {
  variant?: Variant;
  /** Whether the variant is sold, so it can have a price. */
  priced: boolean;
  /** The product's option types; a non-master variant picks one value of each. */
  optionTypes: OptionType[];
  defaultPosition: number;
  error: ApiError | null;
  pending: boolean;
  onSubmit: (values: {
    sku: string;
    position: number;
    optionValueIds?: string[];
    price?: string | null;
  }) => void;
}

function VariantForm({
  variant,
  priced,
  optionTypes,
  defaultPosition,
  error,
  pending,
  onSubmit,
}: VariantFormProps) {
  const t = useTranslations('variants.form');
  const common = useTranslations('common');
  const money = useTranslations('documents.money');
  const currency = useCurrency();
  const [price, setPrice] = useState(
    variant?.price == null
      ? ''
      : minorToDecimal(BigInt(variant.price), currencyFractionDigits(currency)),
  );
  const [priceProblem, setPriceProblem] = useState<
    'invalid' | 'tooLarge' | 'zero' | null
  >(null);
  const [sku, setSku] = useState(variant?.sku ?? '');
  const [position, setPosition] = useState(
    String(variant?.position ?? defaultPosition),
  );

  // The master has no options; a new variant is not the master.
  const hasOptions = variant?.isMaster !== true;
  // The chosen value id per option type id.
  const [chosen, setChosen] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      optionTypes.flatMap((type) => {
        const value = type.values.find((v) =>
          variant?.optionValueIds.includes(v.id),
        );
        return value ? [[type.id, value.id]] : [];
      }),
    ),
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parsePrice(price, currency);
    if (priced && !parsed.ok) {
      setPriceProblem(parsed.problem);
      return;
    }
    setPriceProblem(null);
    // Empty: nothing to send, except removing a price that existed.
    let priceChange: { price?: string | null } = {};
    if (priced && parsed.ok) {
      if (parsed.amount !== null) {
        priceChange = { price: parsed.amount.toString() };
      } else if (variant?.price != null) {
        priceChange = { price: null };
      }
    }
    onSubmit({
      ...priceChange,
      sku: sku.trim(),
      position: Number(position),
      ...(hasOptions && {
        optionValueIds: optionTypes.flatMap((type) => chosen[type.id] ?? []),
      }),
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{variant ? t('editTitle') : t('addTitle')}</DialogTitle>
      </DialogHeader>
      <FormError error={error} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="variant-sku">{t('sku')}</Label>
        <Input
          id="variant-sku"
          value={sku}
          maxLength={64}
          required
          pattern="[A-Za-z0-9][A-Za-z0-9._\-]*"
          title={t('skuHint')}
          onChange={(event) => setSku(event.target.value)}
        />
        <p className="text-muted-foreground text-sm">{t('skuHint')}</p>
      </div>
      {hasOptions &&
        optionTypes.map((type) => (
          <div key={type.id} className="flex flex-col gap-2">
            <Label htmlFor={`variant-option-${type.id}`}>{type.name}</Label>
            <select
              id={`variant-option-${type.id}`}
              className="border-input bg-background h-9 rounded-md border px-3 text-sm"
              value={chosen[type.id] ?? ''}
              required
              onChange={(event) =>
                setChosen((current) => ({
                  ...current,
                  [type.id]: event.target.value,
                }))
              }
            >
              <option value="" disabled>
                {t('optionChoose')}
              </option>
              {type.values.map((value) => (
                <option key={value.id} value={value.id}>
                  {value.name}
                </option>
              ))}
            </select>
          </div>
        ))}
      <div className="flex flex-col gap-2">
        <Label htmlFor="variant-position">{t('position')}</Label>
        <Input
          id="variant-position"
          type="number"
          inputMode="numeric"
          min={0}
          max={10000}
          step={1}
          value={position}
          required
          onChange={(event) => setPosition(event.target.value)}
        />
        <p className="text-muted-foreground text-sm">{t('positionHint')}</p>
      </div>
      {priced && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="variant-price">{t('price', { currency })}</Label>
          <Input
            id="variant-price"
            inputMode="decimal"
            value={price}
            aria-invalid={priceProblem !== null}
            onChange={(event) => setPrice(event.target.value)}
          />
          {priceProblem !== null && (
            <p role="alert" className="text-destructive text-sm">
              {priceProblem === 'zero' ? t('priceZero') : money(priceProblem)}
            </p>
          )}
          <p className="text-muted-foreground text-sm">{t('priceHint')}</p>
        </div>
      )}
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {common('save')}
        </Button>
      </DialogFooter>
    </form>
  );
}
