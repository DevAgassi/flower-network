import { useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { useTranslations } from 'use-intl';
import { type StoreOption, getVariantStock } from '#/catalog/catalog.functions';
import type { FactsRow } from '#/sections/facts';
import type { InShops } from './buy-card';
import { type ShopStock, shopStock } from './product-content';

const subscribeNothing = () => () => {};

/**
 * What the shops have of the variant: a number for the card and a row per
 * shop. Read on the client after hydration, so the HTML of the product stays
 * cacheable and the stock is fresh.
 */
export function useShopStock(
  stores: StoreOption[],
  variantId: string,
): { inShops: InShops; rows: FactsRow[]; shops: ShopStock[] } {
  const t = useTranslations('product.pickup');
  const tDay = useTranslations('weekday');
  const mounted = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  const { data, isError } = useQuery({
    queryKey: ['variant-stock', variantId],
    queryFn: () => getVariantStock({ data: { variantId } }),
    enabled: mounted,
    staleTime: 30_000,
  });

  const when = ({ opening }: ShopStock) => {
    if (!opening) return null;
    return opening.kind === 'weekday'
      ? t('weekday', {
          day: tDay(String(opening.weekday) as '1'),
          time: opening.time,
        })
      : t(opening.kind, { time: opening.time });
  };

  if (!data) {
    return {
      shops: [],
      inShops: isError ? 'failed' : null,
      rows: isError
        ? []
        : stores.map(({ id, name }) => ({ id, name, value: '…' })),
    };
  }
  const shops = shopStock(stores, data);
  return {
    shops,
    inShops: shops.filter((shop) => shop.qty > 0).length,
    rows: shops.map((shop) => ({
      id: shop.id,
      name: shop.name,
      value: shop.qty
        ? [t('left', { count: shop.qty }), when(shop)]
            .filter(Boolean)
            .join(', ')
        : t('none'),
      strong: shop.today,
    })),
  };
}
