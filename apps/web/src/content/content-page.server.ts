import type { ApiSchemas } from '@flower/api-client';
import { type ProductCard, listProducts } from '#/catalog/catalog.functions';
import { getServerEnv } from '#/env.server';
import { moneyFormatter } from '#/i18n/money.server';
import { kilometersFormatter } from '#/i18n/units.server';
import { apiFailure } from '#/lib/api.server';
import { visitorApi } from '#/lib/visitor-api.server';
import type { StoreDelivery } from '#/sections/delivery-prices';
import { PRODUCT_ROW_SIZE } from '#/sections/product-row';
import type { ContentPage } from './content-section';
import { firstPhoto, sectionsOf, shownTaxons } from './page-sections.server';

/** An address staff can give a page; for any other one the API is not asked. */
export const CONTENT_SLUG = /^[a-z0-9-]{1,200}$/;

/** The page with ready props of its sections and the products of its rows. */
export async function withSections(
  page: ApiSchemas['StorefrontContentPage'],
  locale: string,
): Promise<ContentPage> {
  const { blocks, updatedAt: _, ...rest } = page;
  // The text of the page matters more than a list next to it, so a list that
  // cannot be loaded is left out.
  const [products, delivery] = await Promise.all([
    Promise.all(
      shownTaxons(blocks).map(
        async (taxonId): Promise<[string, ProductCard[]]> => {
          try {
            const { items } = await listProducts({
              data: { locale, taxonId, limit: PRODUCT_ROW_SIZE },
            });
            return [taxonId, items];
          } catch {
            return [taxonId, []];
          }
        },
      ),
    ),
    blocks.some(({ type }) => type === 'delivery')
      ? deliveryPrices(locale).catch(() => [])
      : [],
  ]);
  return {
    ...rest,
    image: page.cover?.url ?? firstPhoto(blocks),
    sections: sectionsOf(
      blocks,
      { locale, locales: getServerEnv().LOCALES },
      new Map(products),
      delivery,
    ),
  };
}

/** What every store takes for delivery, written in the locale. */
async function deliveryPrices(locale: string): Promise<StoreDelivery[]> {
  const [{ data, response }, money] = await Promise.all([
    visitorApi().GET('/storefront/delivery-zones', {
      params: { query: { locale } },
    }),
    moneyFormatter(locale),
  ]);
  if (!data) throw apiFailure('/storefront/delivery-zones', response.status);
  const kilometers = kilometersFormatter(locale);
  const amount = (value: string) => (value === '0' ? null : money(value));
  return data.items.map(({ id, name, zones }) => ({
    id,
    name,
    zones: zones.map(({ radiusM, cost, minOrderTotal }) => ({
      distance: kilometers(radiusM),
      cost: amount(cost),
      minOrder: amount(minOrderTotal),
    })),
  }));
}
