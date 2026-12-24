import { Link, useNavigate } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { useAddToCart } from '#/cart/use-add-to-cart';
import {
  type ProductCard as Card,
  getProduct,
} from '#/catalog/catalog.functions';
import { localeRoute } from '#/catalog/locale-data';
import { buttonClass } from './button-class';

/**
 * Button of a card. A product with one variant goes straight to the cart;
 * the listing does not say how many variants there are, so the product is
 * read on the click. Different prices already mean a choice.
 */
function CardAction({ product }: { product: Card }) {
  const t = useTranslations('product.card');
  const { locale } = localeRoute.useLoaderData();
  const navigate = useNavigate();
  const load = useServerFn(getProduct);
  const { status, error, submit } = useAddToCart(locale);
  const className = `${buttonClass.soft} mt-auto h-11 w-full`;

  if (product.priceMin !== product.priceMax) {
    return (
      <Link
        to="/$locale/p/$slug"
        params={{ locale, slug: product.slug }}
        aria-label={t('chooseLabel', { name: product.name })}
        className={className}
      >
        {t('choose')}
      </Link>
    );
  }

  async function onlyVariant(): Promise<string | null> {
    const full = await load({ data: { locale, slug: product.slug } });
    if (full?.variants.length === 1) return full.variants[0]?.id ?? null;
    // Several variants, or no longer sold: the product page tells which.
    await navigate({
      to: '/$locale/p/$slug',
      params: { locale, slug: product.slug },
    });
    return null;
  }

  return (
    <>
      <button
        type="button"
        disabled={status === 'busy'}
        aria-label={t(status === 'added' ? 'addedLabel' : 'addLabel', {
          name: product.name,
        })}
        onClick={() => void submit(onlyVariant, 1)}
        className={className}
      >
        {t(status === 'added' ? 'added' : 'add')}
      </button>
      <p role="status" className="mt-1.5 text-sm text-berry empty:hidden">
        {status === 'failed' ? error : null}
      </p>
    </>
  );
}

/** Photo, name, price ("from" when the variants differ) and one action. */
export function ProductCard({ product }: { product: Card }) {
  const t = useTranslations('product');
  const { locale } = localeRoute.useLoaderData();
  return (
    <li className="grid min-w-0">
      <article className="flex min-w-0 flex-col overflow-hidden rounded-card bg-white shadow-md">
        <Link
          to="/$locale/p/$slug"
          params={{ locale, slug: product.slug }}
          className="block -outline-offset-2"
        >
          {product.image ? (
            <img
              src={product.image.url}
              width={product.image.width}
              height={product.image.height}
              alt={product.image.alt ?? ''}
              loading="lazy"
              className="block aspect-4/5 w-full object-cover"
            />
          ) : (
            <div className="flex aspect-4/5 w-full items-center justify-center bg-sky text-sm text-stone">
              {t('noPhoto')}
            </div>
          )}
          <h3 className="line-clamp-3 min-h-[53px] px-3.5 pt-3 text-[15px] leading-[1.35] break-words">
            {product.name}
          </h3>
        </Link>
        <div className="flex grow flex-col px-3.5 pb-3.5">
          <p className="mt-1.5 mb-3 text-[19px] leading-[1.45] font-semibold">
            {product.priceMin === product.priceMax
              ? product.priceMinText
              : t('from', { price: product.priceMinText })}
          </p>
          <CardAction product={product} />
        </div>
      </article>
    </li>
  );
}

/** Two cards in a row on a phone; five on the full page width. */
export function ProductGrid({ products }: { products: Card[] }) {
  const t = useTranslations('listing');
  if (!products.length) {
    return <p className="py-8 text-stone">{t('empty')}</p>;
  }
  return (
    <ul className="grid grid-cols-2 gap-2.5 md:grid-cols-[repeat(auto-fill,minmax(220px,1fr))] md:gap-3.5">
      {products.map((product) => (
        <ProductCard key={product.id} product={product} />
      ))}
    </ul>
  );
}
