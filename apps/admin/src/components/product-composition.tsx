import { useEffect, useState } from 'react';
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
import type { ApiError } from '#/server/failure';
import {
  type Product,
  type Variant,
  listProducts,
  setVariantComposition,
} from '#/server/products.functions';

type KitType = Variant['kitType'];
const KIT_TYPES: KitType[] = ['none', 'stocked', 'made_to_order'];

/** A recipe line being edited; `qty` is the raw input text. */
interface Line {
  variantId: string;
  sku: string;
  productName: string;
  qty: string;
}

interface Candidate {
  variantId: string;
  sku: string;
  productName: string;
}

interface ProductCompositionProps {
  product: Product;
  /** Called after a save so the page reloads the product. */
  onChanged: () => Promise<void>;
}

function toLines(variant: Variant | undefined): Line[] {
  return (variant?.components ?? []).map((c) => ({
    ...c,
    qty: String(c.qty),
  }));
}

/** Composition block of the product page: kit type and components of one sellable variant. */
export function ProductComposition({
  product,
  onChanged,
}: ProductCompositionProps) {
  const t = useTranslations('composition');
  const common = useTranslations('common');
  const save = useServerFn(setVariantComposition);
  const search = useServerFn(listProducts);

  const sellable = product.variants.filter((variant) =>
    product.sellableVariantIds.includes(variant.id),
  );
  const [variantId, setVariantId] = useState(sellable[0]?.id ?? '');
  const variant = sellable.find((v) => v.id === variantId) ?? sellable[0];

  const [kitType, setKitType] = useState<KitType>(variant?.kitType ?? 'none');
  const [lines, setLines] = useState<Line[]>(() => toLines(variant));
  const [term, setTerm] = useState('');
  const [answer, setAnswer] = useState<{
    query: string;
    items: Candidate[];
  } | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  // Debounced search; stale answers are dropped when the term changes.
  useEffect(() => {
    const query = term.trim();
    if (!query) return;
    let current = true;
    const timer = setTimeout(() => {
      search({ data: { q: query.slice(0, 100), limit: 20 } })
        .then((page) =>
          page.items.flatMap((p) =>
            p.variants
              .filter(
                (v) =>
                  p.sellableVariantIds.includes(v.id) && v.kitType === 'none',
              )
              .map((v) => ({
                variantId: v.id,
                sku: v.sku,
                productName: p.name,
              })),
          ),
        )
        .catch((): Candidate[] => [])
        .then((items) => {
          if (current) setAnswer({ query, items });
        });
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [term, search]);

  if (!variant) return null;

  function pick(id: string) {
    const next = sellable.find((v) => v.id === id);
    setVariantId(id);
    setKitType(next?.kitType ?? 'none');
    setLines(toLines(next));
    setTerm('');
    setError(null);
    setSaved(false);
  }

  function addLine(candidate: Candidate) {
    setSaved(false);
    setLines((current) => [...current, { ...candidate, qty: '1' }]);
    setTerm('');
  }

  const query = term.trim();
  const searching = query !== '' && answer?.query !== query;
  const offered = (answer?.items ?? []).filter(
    (c) =>
      c.variantId !== variant.id &&
      !lines.some((line) => line.variantId === c.variantId),
  );

  const effectiveLines = kitType === 'none' ? [] : lines;
  const validQty = effectiveLines.every((line) => {
    const qty = Number(line.qty);
    return Number.isInteger(qty) && qty >= 1 && qty <= 1000;
  });
  const canSave =
    !pending &&
    validQty &&
    (kitType === 'none' || (lines.length >= 1 && lines.length <= 50));

  async function onSave() {
    if (!variant) return;
    setPending(true);
    setError(null);
    setSaved(false);
    try {
      const result = await save({
        data: {
          productId: product.id,
          variantId: variant.id,
          kitType,
          components: effectiveLines.map((line) => ({
            variantId: line.variantId,
            qty: Number(line.qty),
          })),
        },
      });
      if (result.ok) {
        if (kitType === 'none') setLines([]);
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
        {sellable.length > 1 && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="composition-variant">{t('variant')}</Label>
            <select
              id="composition-variant"
              className="border-input bg-background h-9 rounded-md border px-3 text-sm"
              value={variant.id}
              onChange={(event) => pick(event.target.value)}
            >
              {sellable.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.sku}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex flex-col gap-2">
          <Label htmlFor="composition-kind">{t('kitType')}</Label>
          <select
            id="composition-kind"
            className="border-input bg-background h-9 rounded-md border px-3 text-sm"
            value={kitType}
            onChange={(event) => {
              setSaved(false);
              setKitType(event.target.value as KitType);
            }}
          >
            {KIT_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`kitTypes.${type}`)}
              </option>
            ))}
          </select>
          <p className="text-muted-foreground text-sm">
            {t(`kitTypeHints.${kitType}`)}
          </p>
        </div>

        {kitType !== 'none' && (
          <>
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">{t('components')}</h3>
              {lines.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {t('noComponents')}
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('columns.sku')}</TableHead>
                      <TableHead>{t('columns.product')}</TableHead>
                      <TableHead>{t('columns.qty')}</TableHead>
                      <TableHead className="text-right">
                        <span className="sr-only">{t('columns.actions')}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {lines.map((line) => (
                      <TableRow key={line.variantId}>
                        <TableCell className="font-medium">
                          {line.sku}
                        </TableCell>
                        <TableCell>{line.productName}</TableCell>
                        <TableCell>
                          <Input
                            aria-label={`${t('columns.qty')}: ${line.sku}`}
                            className="w-24"
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={1000}
                            step={1}
                            value={line.qty}
                            onChange={(event) => {
                              setSaved(false);
                              setLines((current) =>
                                current.map((l) =>
                                  l.variantId === line.variantId
                                    ? { ...l, qty: event.target.value }
                                    : l,
                                ),
                              );
                            }}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSaved(false);
                              setLines((current) =>
                                current.filter(
                                  (l) => l.variantId !== line.variantId,
                                ),
                              );
                            }}
                          >
                            {t('remove')}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="composition-search">{t('search')}</Label>
              <Input
                id="composition-search"
                value={term}
                maxLength={100}
                placeholder={t('searchPlaceholder')}
                onChange={(event) => setTerm(event.target.value)}
              />
              {searching && (
                <p className="text-muted-foreground text-sm">
                  {t('searching')}
                </p>
              )}
              {query && !searching && (
                <ul className="flex flex-col gap-1">
                  {offered.length === 0 && (
                    <li className="text-muted-foreground text-sm">
                      {t('noResults')}
                    </li>
                  )}
                  {offered.map((candidate) => (
                    <li
                      key={candidate.variantId}
                      className="flex items-center justify-between gap-2 text-sm"
                    >
                      <span>
                        <span className="font-medium">{candidate.sku}</span>
                        {' · '}
                        {candidate.productName}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => addLine(candidate)}
                      >
                        {t('add')}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}

        {saved && !error && (
          <Alert role="status">
            <AlertDescription>{t('saved')}</AlertDescription>
          </Alert>
        )}
        <div>
          <Button disabled={!canSave} onClick={onSave}>
            {common('save')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
