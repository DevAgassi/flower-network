import type { ApiSchemas } from '@flower/api-client';

// What an article belongs to (CNT-04): its rubric, tags, categories and
// products. They are not a part of the draft: once saved, they work at once.

export interface ArticleLinks {
  rubricId: string;
  tagIds: string[];
  taxonIds: string[];
  /** In the order visitors see them. */
  productIds: string[];
}

/** Null for a page, which has none. */
export function linksOf({
  rubricId,
  links,
}: Pick<ApiSchemas['ContentPage'], 'rubricId' | 'links'>): ArticleLinks | null {
  return rubricId && links
    ? {
        rubricId,
        tagIds: links.tagIds,
        taxonIds: links.taxonIds,
        productIds: links.products.map(({ id }) => id),
      }
    : null;
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/** Only products have an order. */
export function sameLinks(
  a: ArticleLinks | null,
  b: ArticleLinks | null,
): boolean {
  if (!a || !b) return a === b;
  return (
    a.rubricId === b.rubricId &&
    sameSet(a.tagIds, b.tagIds) &&
    sameSet(a.taxonIds, b.taxonIds) &&
    a.productIds.join() === b.productIds.join()
  );
}
