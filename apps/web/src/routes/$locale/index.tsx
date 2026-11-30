import { Link, createFileRoute } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { listProducts } from '#/catalog/catalog.functions';
import { categorySplat, childTaxons } from '#/catalog/catalog-paths';
import {
  localeDataOf,
  localeRoute,
  siteOf,
  translatorOf,
} from '#/catalog/locale-data';
import { ProductGrid } from '#/components/product-card';
import { seoHead } from '#/seo/seo';

const NEWEST = 12;

/** Home of a locale: the categories and the newest products. */
export const Route = createFileRoute('/$locale/')({
  loader: ({ params }) =>
    listProducts({ data: { locale: params.locale, limit: NEWEST } }),
  head: ({ matches }) => {
    const data = localeDataOf(matches);
    if (!data) return {};
    const t = translatorOf(data);
    return seoHead(siteOf(data), {
      path: '',
      title: t('meta.title'),
      description: t('meta.description'),
    });
  },
  component: Home,
});

function Home() {
  const t = useTranslations('home');
  const page = Route.useLoaderData();
  const { locale, taxonomies } = localeRoute.useLoaderData();

  return (
    <>
      <h1 className="text-3xl font-bold">{t('title')}</h1>
      {taxonomies.map((taxonomy) => (
        <section key={taxonomy.id} className="mt-6">
          <h2 className="text-lg font-semibold">{taxonomy.name}</h2>
          <ul className="mt-2 flex flex-wrap gap-2">
            {childTaxons(taxonomy, null).map((taxon) => (
              <li key={taxon.id}>
                <Link
                  to="/$locale/c/$"
                  params={{
                    locale,
                    _splat: categorySplat(taxonomy.slug, taxon.path),
                  }}
                  className="inline-block rounded-full border px-3 py-1 text-sm hover:bg-neutral-100"
                >
                  {taxon.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section className="mt-10">
        <h2 className="mb-4 text-2xl font-semibold">{t('newest')}</h2>
        <ProductGrid products={page.items} />
        <p className="mt-6">
          <Link
            to="/$locale/products"
            params={{ locale }}
            className="underline"
          >
            {t('seeAll')}
          </Link>
        </p>
      </section>
    </>
  );
}
