import { useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { nestTaxons, type TaxonNode } from '#/catalog/tree';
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
import { type Product, setProductTaxons } from '#/server/products.functions';
import type { CategoryTree } from '#/server/taxonomies.functions';

interface ProductTaxonsProps {
  product: Product;
  trees: CategoryTree[];
  onChanged: () => Promise<void>;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

/** Categories block of the product page: a checkbox tree per taxonomy; Save replaces the product's taxons. */
export function ProductTaxons({
  product,
  trees,
  onChanged,
}: ProductTaxonsProps) {
  const t = useTranslations('products.categories');
  const common = useTranslations('common');
  const save = useServerFn(setProductTaxons);
  const [selected, setSelected] = useState<string[]>(product.taxonIds);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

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
        data: { id: product.id, taxonIds: selected },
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

  function renderNodes(nodes: TaxonNode[]) {
    return (
      <ul className="flex flex-col gap-2">
        {nodes.map(({ taxon, children }) => (
          <li key={taxon.id} className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Checkbox
                id={`taxon-${taxon.id}`}
                checked={selected.includes(taxon.id)}
                onCheckedChange={(checked) =>
                  toggle(taxon.id, checked === true)
                }
              />
              <Label htmlFor={`taxon-${taxon.id}`}>{taxon.name}</Label>
            </div>
            {children.length > 0 && (
              <div className="ml-6">{renderNodes(children)}</div>
            )}
          </li>
        ))}
      </ul>
    );
  }

  const nonEmpty = trees.filter((tree) => tree.taxons.length > 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <FormError error={error} />
        {nonEmpty.length === 0 && (
          <p className="text-muted-foreground text-sm">{t('none')}</p>
        )}
        {nonEmpty.map(({ taxonomy, taxons }) => (
          <fieldset key={taxonomy.id} className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">
              {taxonomy.name}
            </legend>
            {renderNodes(nestTaxons(taxons))}
          </fieldset>
        ))}
        {saved && !error && (
          <Alert role="status">
            <AlertDescription>{t('saved')}</AlertDescription>
          </Alert>
        )}
        <div>
          <Button
            disabled={pending || sameSet(selected, product.taxonIds)}
            onClick={onSave}
          >
            {common('save')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
