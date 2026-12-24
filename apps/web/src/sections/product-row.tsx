import type { ProductCard as Card } from '#/catalog/catalog.functions';
import { ProductCard } from '#/components/product-card';
import { type LabelledLink, SectionHeading } from './section-parts';

/** Products shown on the full width; a narrower screen shows one less. */
export const PRODUCT_ROW_SIZE = 5;

/** One row of product cards: five, four on a narrower screen (two by two on a phone). */
export function ProductRow({
  title,
  link,
  products,
}: {
  title: string;
  link?: LabelledLink;
  products: Card[];
}) {
  if (!products.length) return null;
  return (
    <section>
      <SectionHeading title={title} link={link} />
      <ul className="grid grid-cols-2 gap-2.5 max-xl:*:nth-[5]:hidden md:grid-cols-4 md:gap-3.5 xl:grid-cols-5">
        {products.slice(0, PRODUCT_ROW_SIZE).map((product) => (
          <ProductCard key={product.id} product={product} />
        ))}
      </ul>
    </section>
  );
}
