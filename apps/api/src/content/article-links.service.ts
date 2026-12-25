import { Inject, Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { CatalogService } from '../catalog/catalog.service.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { badRequest } from './content-errors.js';
import { ContentTopicsService } from './content-topics.service.js';
import {
  contentPageProducts,
  contentPageTags,
  contentPageTaxons,
} from './content.schema.js';

/** What an article is linked with; the catalog rows that are gone are left out. */
export interface ArticleLinks {
  tagIds: string[];
  taxonIds: string[];
  /** In the order staff chose them. */
  products: { id: string; name: string }[];
}

/** Whole lists; one that is absent stays. */
export interface ArticleLinksChange {
  tagIds?: readonly string[];
  taxonIds?: readonly string[];
  productIds?: readonly string[];
}

/** Tags, categories and products of articles (CNT-04). */
@Injectable()
export class ArticleLinksService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly catalog: CatalogService,
    private readonly topics: ContentTopicsService,
  ) {}

  async of(pageId: string): Promise<ArticleLinks> {
    const [tags, taxons, products] = await Promise.all([
      this.db
        .select({ id: contentPageTags.topicId })
        .from(contentPageTags)
        .where(eq(contentPageTags.pageId, pageId))
        .orderBy(asc(contentPageTags.topicId)),
      this.db
        .select({ id: contentPageTaxons.taxonId })
        .from(contentPageTaxons)
        .where(eq(contentPageTaxons.pageId, pageId))
        .orderBy(asc(contentPageTaxons.taxonId)),
      this.db
        .select({ id: contentPageProducts.productId })
        .from(contentPageProducts)
        .where(eq(contentPageProducts.pageId, pageId))
        .orderBy(asc(contentPageProducts.position)),
    ]);
    const [liveTaxons, names] = await Promise.all([
      this.catalog.existingTaxonIds(taxons.map(({ id }) => id)),
      this.catalog.productNames(products.map(({ id }) => id)),
    ]);
    return {
      tagIds: tags.map(({ id }) => id),
      taxonIds: taxons.flatMap(({ id }) => (liveTaxons.has(id) ? id : [])),
      products: products.flatMap(({ id }) => {
        const name = names.get(id);
        return name === undefined ? [] : { id, name };
      }),
    };
  }

  /** Replaces the given lists; the caller holds the lock of the page. */
  async replace(
    tx: Transaction,
    pageId: string,
    { tagIds, taxonIds, productIds }: ArticleLinksChange,
  ): Promise<void> {
    if (tagIds) {
      const known = await this.topics.existing('tag', tagIds, tx);
      assertKnown('unknown_tag', tagIds, known);
      await tx
        .delete(contentPageTags)
        .where(eq(contentPageTags.pageId, pageId));
      if (tagIds.length) {
        await tx
          .insert(contentPageTags)
          .values(tagIds.map((topicId) => ({ pageId, topicId })));
      }
    }
    if (taxonIds) {
      const known = await this.catalog.existingTaxonIds(taxonIds, tx);
      assertKnown('unknown_category', taxonIds, known);
      await tx
        .delete(contentPageTaxons)
        .where(eq(contentPageTaxons.pageId, pageId));
      if (taxonIds.length) {
        await tx
          .insert(contentPageTaxons)
          .values(taxonIds.map((taxonId) => ({ pageId, taxonId })));
      }
    }
    if (productIds) {
      const known = await this.catalog.existingProductIds(productIds, tx);
      assertKnown('unknown_product', productIds, known);
      await tx
        .delete(contentPageProducts)
        .where(eq(contentPageProducts.pageId, pageId));
      if (productIds.length) {
        await tx.insert(contentPageProducts).values(
          productIds.map((productId, position) => ({
            pageId,
            productId,
            position,
          })),
        );
      }
    }
  }
}

function assertKnown(
  code: string,
  ids: readonly string[],
  known: ReadonlySet<string>,
): void {
  const missing = ids.filter((id) => !known.has(id));
  if (missing.length) {
    throw badRequest(code, `Not found: ${missing.join(', ')}`);
  }
}
