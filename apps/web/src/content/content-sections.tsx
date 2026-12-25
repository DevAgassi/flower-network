import { useTranslations } from 'use-intl';
import { taxonPath } from '#/catalog/catalog-paths';
import { localeRoute } from '#/catalog/locale-data';
import { StoreList } from '#/components/store-list';
import { Banner } from '#/sections/banner';
import { BouquetLife } from '#/sections/bouquet-life';
import { DeliveryPrices } from '#/sections/delivery-prices';
import { Facts } from '#/sections/facts';
import { Photo } from '#/sections/photo';
import { PhotoCards } from '#/sections/photo-cards';
import { ProductRow } from '#/sections/product-row';
import { Questions } from '#/sections/questions';
import { RichText } from '#/sections/rich-text';
import { PageSections } from '#/sections/section-parts';
import type { ContentSection } from './content-section';

/** The blocks of a content page, each drawn by its section. */
export function ContentSections({ sections }: { sections: ContentSection[] }) {
  return (
    <PageSections>
      {sections.map((section) => (
        <Section key={section.id} section={section} />
      ))}
    </PageSections>
  );
}

function Section({ section }: { section: ContentSection }) {
  switch (section.type) {
    case 'text':
      return <RichText {...section} />;
    case 'photo':
      return <Photo {...section} />;
    case 'banner':
      return <Banner {...section} />;
    case 'cards':
      return <PhotoCards {...section} />;
    case 'questions':
      return <Questions {...section} />;
    case 'facts':
      return <Facts {...section} />;
    case 'steps':
      return <BouquetLife {...section} />;
    case 'products':
      return <TaxonProducts {...section} />;
    case 'delivery':
      return <DeliveryPrices {...section} />;
    case 'stores':
      return <Stores title={section.title} />;
  }
}

/** Every active store of the network. */
function Stores({ title }: { title: string }) {
  const { locale, stores } = localeRoute.useLoaderData();
  if (!stores.length) return null;
  return (
    <section>
      <h2 className="section-title">{title}</h2>
      <StoreList stores={stores} locale={locale} heading="h3" />
    </section>
  );
}

/** Products of a category with a link to all of them. */
function TaxonProducts({
  title,
  taxonId,
  products,
}: Extract<ContentSection, { type: 'products' }>) {
  const t = useTranslations('contentPage');
  const { locale, taxonomies } = localeRoute.useLoaderData();
  const path = taxonPath(taxonomies, taxonId, locale);
  return (
    <ProductRow
      title={title}
      link={path ? { label: t('allProducts'), path } : undefined}
      products={products}
    />
  );
}
