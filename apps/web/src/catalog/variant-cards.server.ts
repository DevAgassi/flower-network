import { visitorApi } from '#/lib/visitor-api.server';
import type { VariantCard } from './catalog.functions';

/** The API reads this many at once (`MAX_VARIANT_CARDS`). */
const PAGE = 100;

/**
 * Cards of the variants by id, in the page locale. A line is complete without
 * its card, so an API that does not answer costs the photos, not the page.
 */
export async function variantCards(
  ids: readonly string[],
  locale: string,
): Promise<Map<string, VariantCard>> {
  const unique = [...new Set(ids)];
  const pages = Array.from(
    { length: Math.ceil(unique.length / PAGE) },
    (_, i) => unique.slice(i * PAGE, (i + 1) * PAGE),
  );
  try {
    const answers = await Promise.all(
      pages.map((page) =>
        visitorApi().GET('/storefront/variants', {
          params: { query: { ids: page.join(','), locale } },
        }),
      ),
    );
    return new Map(
      answers.flatMap(({ data }) =>
        (data?.items ?? []).map((card) => [card.id, card] as const),
      ),
    );
  } catch {
    return new Map();
  }
}
