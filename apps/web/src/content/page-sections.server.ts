import type { ApiSchemas } from '@flower/api-client';
import type { ProductCard } from '#/catalog/catalog.functions';
import type { StoreDelivery } from '#/sections/delivery-prices';
import type { SectionPhoto } from '#/sections/section-parts';
import { type LinkSite, contentLink } from './content-links';
import type { ContentSection } from './content-section';
import { parseMarkdown } from './markdown.server';

type Block = ApiSchemas['StorefrontContentBlock'];

/** The categories whose products a page shows, each once. */
export function shownTaxons(blocks: readonly Block[]): string[] {
  return [
    ...new Set(
      blocks.flatMap((block) =>
        block.type === 'products' && block.taxonId ? [block.taxonId] : [],
      ),
    ),
  ];
}

/**
 * The blocks of a page as sections of the storefront. A block that has
 * nothing to show (its photo is gone, its category is empty) is left out.
 */
export function sectionsOf(
  blocks: readonly Block[],
  site: LinkSite,
  products: ReadonlyMap<string, ProductCard[]>,
  delivery: StoreDelivery[] = [],
): ContentSection[] {
  const link = (address: string) => contentLink(address, site);
  /** `alt` is empty where the text next to the photo already says it. */
  const photo = (
    source: ApiSchemas['ContentPhoto'] | null,
    alt: string | null = null,
  ): SectionPhoto | null => source && { ...source, alt };

  return blocks.flatMap((block): ContentSection[] => {
    const { id } = block;
    switch (block.type) {
      case 'text':
        return [
          {
            type: 'text',
            id,
            title: block.title || undefined,
            body: parseMarkdown(block.body, { top: block.title ? 3 : 2, link }),
          },
        ];
      case 'photo': {
        const shown = photo(block.photo, block.alt);
        if (!shown) return [];
        return [
          {
            type: 'photo',
            id,
            photo: shown,
            caption: block.caption || undefined,
          },
        ];
      }
      case 'banner': {
        const target = block.link && link(block.link.href);
        const shown = photo(block.photo);
        return [
          {
            type: 'banner',
            id,
            title: block.title,
            text: block.text || undefined,
            link:
              block.link && target
                ? { ...target, label: block.link.label }
                : undefined,
            tone: block.tone,
            photo: shown ? { ...shown, place: block.place } : undefined,
          },
        ];
      }
      case 'cards':
        return [
          {
            type: 'cards',
            id,
            title: block.title,
            cards: block.items.flatMap((item) => {
              const target = link(item.href);
              if (!target) return [];
              return [
                {
                  ...target,
                  label: item.label,
                  text: item.text,
                  tone: item.tone,
                  photo: photo(item.photo),
                },
              ];
            }),
          },
        ];
      case 'questions':
        return [
          { type: 'questions', id, title: block.title, questions: block.items },
        ];
      case 'facts':
        return [
          {
            type: 'facts',
            id,
            tables: block.tables.map(({ title, rows }) => ({
              title,
              rows: rows.map(({ note, ...row }, index) => ({
                ...row,
                id: String(index),
                note: note || undefined,
              })),
            })),
          },
        ];
      case 'steps':
        return [
          {
            type: 'steps',
            id,
            title: block.title,
            tone: block.tone,
            steps: block.items,
          },
        ];
      case 'products': {
        const { taxonId } = block;
        const shown = taxonId ? products.get(taxonId) : undefined;
        if (!taxonId || !shown?.length) return [];
        return [
          {
            type: 'products',
            id,
            title: block.title,
            taxonId,
            products: shown,
          },
        ];
      }
      case 'delivery':
        if (!delivery.length) return [];
        return [{ type: 'delivery', id, title: block.title, stores: delivery }];
      case 'stores':
        return [{ type: 'stores', id, title: block.title }];
      // A block newer than this storefront: the rest of the page is shown.
      default:
        return [];
    }
  });
}

/** The first photo of a page, for its card in a social network. */
export function firstPhoto(blocks: readonly Block[]): string | null {
  for (const block of blocks) {
    if ((block.type === 'photo' || block.type === 'banner') && block.photo) {
      return block.photo.url;
    }
  }
  return null;
}
