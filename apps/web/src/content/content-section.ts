import type { ComponentProps } from 'react';
import type { ProductCard } from '#/catalog/catalog.functions';
import type { Banner } from '#/sections/banner';
import type { BouquetLife } from '#/sections/bouquet-life';
import type { DeliveryPrices } from '#/sections/delivery-prices';
import type { Facts } from '#/sections/facts';
import type { Photo } from '#/sections/photo';
import type { PhotoCards } from '#/sections/photo-cards';
import type { Questions } from '#/sections/questions';
import type { RichText } from '#/sections/rich-text';
import type { SectionPhoto } from '#/sections/section-parts';

/** A block of a content page: a section of `#/sections` with its props. */
export type ContentSection = { id: string } & (
  | ({ type: 'text' } & ComponentProps<typeof RichText>)
  | ({ type: 'photo' } & ComponentProps<typeof Photo>)
  | ({ type: 'banner' } & ComponentProps<typeof Banner>)
  | ({ type: 'cards' } & ComponentProps<typeof PhotoCards>)
  | ({ type: 'questions' } & ComponentProps<typeof Questions>)
  | ({ type: 'facts' } & ComponentProps<typeof Facts>)
  | ({ type: 'steps' } & ComponentProps<typeof BouquetLife>)
  | ({ type: 'delivery' } & ComponentProps<typeof DeliveryPrices>)
  /** The stores are those of the layout, which every page has. */
  | { type: 'stores'; title: string }
  | {
      type: 'products';
      title: string;
      /** The category of the products: its page is linked. */
      taxonId: string;
      products: ProductCard[];
    }
);

/** A page or an article of staff, ready to be drawn. */
export interface ContentPage {
  slug: string;
  title: string;
  seoTitle: string | null;
  seoDescription: string | null;
  /** The summary and the cover are null for a page that is not an article. */
  summary: string | null;
  cover: SectionPhoto | null;
  /** Address of the photo for social networks. */
  image: string | null;
  sections: ContentSection[];
  /** Language of the content; null for the default version. */
  locale: string | null;
  /** Languages with a version of their own. */
  locales: string[];
}
