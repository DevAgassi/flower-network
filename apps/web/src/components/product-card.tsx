import { Link } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import type { ProductCard as Card } from '#/catalog/catalog.functions';
import { localeRoute } from '#/catalog/locale-data';

/** The price, or "from {lowest}" when the variants differ; text formatted by the server function. */
function PriceRange({ product }: { product: Card }) {
  const t = useTranslations('product');
  const lowest = product.priceMinText;
  return (
    <>
      {product.priceMin === product.priceMax
        ? lowest
        : t('from', { price: lowest })}
    </>
  );
}

export function ProductCard({ product }: { product: Card }) {
  const t = useTranslations('product');
  const { locale } = localeRoute.useLoaderData();
  return (
    <li>
      <Link
        to="/$locale/p/$slug"
        params={{ locale, slug: product.slug }}
        className="group block"
      >
        <div className="aspect-square overflow-hidden rounded bg-neutral-100">
          {product.image ? (
            <img
              src={product.image.url}
              width={product.image.width}
              height={product.image.height}
              alt={product.image.alt ?? product.name}
              loading="lazy"
              className="h-full w-full object-cover transition group-hover:scale-105"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-neutral-500">
              {t('noPhoto')}
            </div>
          )}
        </div>
        <h3 className="mt-2 font-medium group-hover:underline">
          {product.name}
        </h3>
        <p className="text-sm">
          <PriceRange product={product} />
        </p>
      </Link>
    </li>
  );
}

export function ProductGrid({ products }: { products: Card[] }) {
  const t = useTranslations('listing');
  if (!products.length) {
    return <p className="py-8 text-neutral-600">{t('empty')}</p>;
  }
  return (
    <ul className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-4">
      {products.map((product) => (
        <ProductCard key={product.id} product={product} />
      ))}
    </ul>
  );
}
