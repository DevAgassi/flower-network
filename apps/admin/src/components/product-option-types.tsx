import { useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card';
import { Checkbox } from '#/components/ui/checkbox';
import { Label } from '#/components/ui/label';
import type { ApiError } from '#/server/failure';
import type { OptionType } from '#/server/option-types.functions';
import {
  type Product,
  setProductOptionTypes,
} from '#/server/products.functions';

interface ProductOptionTypesProps {
  product: Product;
  optionTypes: OptionType[];
  onChanged: () => Promise<void>;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

/** Options block of the product page: which option types the variants differ by. Saved in the list's order. */
export function ProductOptionTypes({
  product,
  optionTypes,
  onChanged,
}: ProductOptionTypesProps) {
  const t = useTranslations('products.options');
  const common = useTranslations('common');
  const save = useServerFn(setProductOptionTypes);
  const [selected, setSelected] = useState<string[]>(product.optionTypeIds);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  // Adding a type is impossible while variants exist: they would lack its value.
  const hasVariants = product.variants.some((variant) => !variant.isMaster);

  function toggle(id: string, checked: boolean) {
    setSaved(false);
    setSelected((current) =>
      checked
        ? [...current, id]
        : current.filter((currentId) => currentId !== id),
    );
  }

  async function onSave() {
    setPending(true);
    setError(null);
    setSaved(false);
    try {
      const result = await save({
        data: {
          id: product.id,
          // Keep the product's current order; newly ticked types go last.
          optionTypeIds: selected,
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

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <FormError error={error} />
        {optionTypes.length === 0 && (
          <p className="text-muted-foreground text-sm">{t('none')}</p>
        )}
        <ul className="flex flex-col gap-2">
          {optionTypes.map((type) => (
            <li key={type.id} className="flex items-center gap-2">
              <Checkbox
                id={`option-type-${type.id}`}
                checked={selected.includes(type.id)}
                disabled={
                  hasVariants && !product.optionTypeIds.includes(type.id)
                }
                onCheckedChange={(checked) => toggle(type.id, checked === true)}
              />
              <Label htmlFor={`option-type-${type.id}`}>{type.name}</Label>
            </li>
          ))}
        </ul>
        {hasVariants && (
          <p className="text-muted-foreground text-sm">{t('lockedHint')}</p>
        )}
        {saved && !error && (
          <Alert role="status">
            <AlertDescription>{t('saved')}</AlertDescription>
          </Alert>
        )}
        <div>
          <Button
            disabled={pending || sameSet(selected, product.optionTypeIds)}
            onClick={onSave}
          >
            {common('save')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
