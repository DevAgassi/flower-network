import { Link } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { localeRoute } from '#/catalog/locale-data';
import { type MenuLink, menuGroups, topLinks } from '#/catalog/navigation';

function CategoryLink({
  link,
  className,
}: {
  link: MenuLink;
  className: string;
}) {
  const { locale } = localeRoute.useLoaderData();
  return (
    <Link
      to="/$locale/c/$"
      params={{ locale, _splat: link.splat }}
      className={className}
    >
      {link.name}
    </Link>
  );
}

/** The open catalog on a computer: a column per category with children. */
export function SiteMenu() {
  const t = useTranslations('nav');
  const { locale, taxonomies } = localeRoute.useLoaderData();
  return (
    <nav
      aria-label={t('catalog')}
      className="border-b border-line bg-white shadow-xl"
    >
      <div className="page-column grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-10 gap-y-8 pt-8 pb-10">
        {menuGroups(taxonomies).map((group) => (
          <div key={group.id}>
            <h2 className="mb-2.5 font-serif text-xl leading-[1.3] font-medium tracking-[-0.015em]">
              {group.splat ? (
                <Link
                  to="/$locale/c/$"
                  params={{ locale, _splat: group.splat }}
                >
                  {group.title}
                </Link>
              ) : (
                group.title
              )}
            </h2>
            <ul>
              {group.links.map((link) => (
                <li key={link.id}>
                  <CategoryLink link={link} className="block py-[7px]" />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}

/**
 * The open catalog on a phone: the first tree as tiles, the other trees
 * (occasions) as chips. Tiles get photos when categories have them.
 */
export function SiteMenuPhone() {
  const t = useTranslations('nav');
  const { locale, taxonomies } = localeRoute.useLoaderData();
  const [main, ...others] = taxonomies;
  return (
    <nav aria-label={t('catalog')} className="bg-milk px-4 pt-4 pb-5">
      <ul className="grid grid-cols-2 gap-2.5">
        <li className="grid">
          <Link
            to="/$locale/products"
            params={{ locale }}
            className="flex min-h-14 items-center rounded-card bg-white px-3 py-2 leading-tight font-medium shadow-md"
          >
            {t('allProducts')}
          </Link>
        </li>
        {main &&
          topLinks(main).map((link) => (
            <li key={link.id} className="grid">
              <CategoryLink
                link={link}
                className="flex min-h-14 items-center rounded-card bg-white px-3 py-2 leading-tight font-medium shadow-md"
              />
            </li>
          ))}
      </ul>
      {others.map((taxonomy) => (
        <div key={taxonomy.id}>
          <h2 className="mt-5 mb-2.5 font-serif text-xl leading-[1.2] tracking-[-0.015em]">
            {taxonomy.name}
          </h2>
          <ul className="flex flex-wrap gap-2">
            {topLinks(taxonomy).map((link) => (
              <li key={link.id}>
                <CategoryLink
                  link={link}
                  className="flex min-h-11 items-center rounded-full bg-white px-3.5 py-1.5 text-[15px] shadow-sm"
                />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
