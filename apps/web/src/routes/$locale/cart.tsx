import { Link, createFileRoute } from '@tanstack/react-router';
import { useId, useRef } from 'react';
import { useTranslations } from 'use-intl';
import { useCustomerQuery } from '#/account/use-customer';
import {
  type CartWithCards,
  getCartStock,
  getCartWithCards,
  getStoreLocations,
} from '#/cart/cart.functions';
import { CartLine } from '#/cart/cart-line';
import { CartPromo } from '#/cart/cart-promo';
import {
  type CartStock,
  type StoreFit,
  closestStore,
  storeFits,
  storesWith,
} from '#/cart/store-fit';
import { useCartChanges } from '#/cart/use-cart-changes';
import { getNetworkClock, listProducts } from '#/catalog/catalog.functions';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import { Alarm } from '#/components/alarm';
import { buttonClass } from '#/components/button-class';
import { BagIcon } from '#/components/icons';
import { PhoneTotalBar } from '#/components/phone-bar';
import { SelectBox } from '#/components/select-box';
import { useNextOpening } from '#/components/store-hours';
import { Totals } from '#/components/totals';
import { PRODUCT_ROW_SIZE, ProductRow } from '#/sections/product-row';
import { seoHead } from '#/seo/seo';

/** The cart: `/{locale}/cart`, private to the visitor, never indexed. */
export const Route = createFileRoute('/$locale/cart')({
  loader: {
    // Never the cart of the last visit: it may belong to a customer who has
    // signed out since (IAM-07).
    staleReloadMode: 'blocking',
    handler: async ({ params }) => {
      const data = { locale: params.locale };
      const [cart, stores, clock] = await Promise.all([
        getCartWithCards({ data }),
        getStoreLocations({ data }),
        getNetworkClock(),
      ]);
      const newest = cart?.items.length
        ? []
        : (await listProducts({ data: { ...data, limit: PRODUCT_ROW_SIZE } }))
            .items;
      const stock = cart?.items.length
        ? await getCartStock({
            data: { variantIds: cart.items.map((item) => item.variantId) },
          })
        : null;
      return { cart, stores, clock, newest, stock };
    },
  },
  head: ({ matches }) => {
    const data = localeDataOf(matches);
    if (!data) return {};
    return seoHead(siteOf(data), {
      title: `${translatorOf(data)('cart.title')} · ${translatorOf(data)('meta.title')}`,
      noindex: true,
    });
  },
  component: CartPage,
});

function CartPage() {
  const { cart, stock } = Route.useLoaderData();
  return cart?.items.length ? (
    <FullCart cart={cart} stock={stock} />
  ) : (
    <EmptyCart />
  );
}

function EmptyCart() {
  const t = useTranslations('cart');
  const tHome = useTranslations('home.newest');
  const { locale } = Route.useParams();
  const { newest } = Route.useLoaderData();
  // Null once it is known that nobody is signed in.
  const signedIn = useCustomerQuery();
  return (
    <div className="card-page">
      <h1 className="page-title">{t('title')}</h1>
      <div className="white-card mt-4 flex flex-col items-center gap-4 py-11 text-center md:mt-6 md:py-18">
        <span className="flex size-[72px] items-center justify-center rounded-full bg-rose-tint text-rose *:size-[34px]">
          <BagIcon />
        </span>
        <h2 className="card-title md:text-[26px]">{t('empty')}</h2>
        <Link
          to="/$locale/products"
          params={{ locale }}
          className={`${buttonClass.buy} h-[54px] min-w-60`}
        >
          {t('browse')}
        </Link>
        {signedIn.data === null && (
          <p className="mt-1.5 text-stone">
            {t('signInHint')}{' '}
            <Link
              to="/$locale/account/sign-in"
              params={{ locale }}
              search={{ redirect: `/${locale}/cart` }}
              className="text-blue"
            >
              {t('signIn')}
            </Link>
          </p>
        )}
      </div>
      <div className="mt-9 md:mt-12">
        <ProductRow
          title={tHome('title')}
          link={{ label: tHome('all'), path: `/${locale}/products` }}
          products={newest}
        />
      </div>
    </div>
  );
}

function FullCart({
  cart,
  stock,
}: {
  cart: CartWithCards;
  /** Null when it is not known what the stores have. */
  stock: CartStock | null;
}) {
  const t = useTranslations('cart');
  const { locale } = Route.useParams();
  const { stores, clock } = Route.useLoaderData();
  const changes = useCartChanges(locale);
  const nextOpening = useNextOpening();
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();

  const store = stores.find((s) => s.id === (changes.store ?? cart.locationId));
  const opening = store && nextOpening(store.hours, clock);
  const fits = stock && storeFits(cart.items, stores, stock);
  const fitOf = (storeId: string) => fits?.find((f) => f.id === storeId);
  const problems = cart.items.filter((item) => item.issues.length).length;
  const storeIssue = cart.issues.find(
    (issue) =>
      issue === 'location_required' || issue === 'location_unavailable',
  );
  const hint = cart.checkoutReady
    ? t('deliveryLater')
    : problems
      ? t('fixLines')
      : cart.issues[0] && t(`issues.${cart.issues[0]}`);
  const storeLabel = (name: string, fit: StoreFit | undefined) => {
    if (!fit) return name;
    const { length } = fit.missing;
    return length
      ? t('fit.lacks', { name, count: length })
      : t('fit.all', { name });
  };
  const next = (className: string) =>
    cart.checkoutReady ? (
      <Link
        to="/$locale/checkout"
        params={{ locale }}
        className={`${buttonClass.buy} ${className}`}
      >
        {t('checkout')}
      </Link>
    ) : (
      <button
        type="button"
        disabled
        aria-describedby={`${id}-hint`}
        className={`${buttonClass.buyOff} ${className}`}
      >
        {t('checkout')}
      </button>
    );

  return (
    <div className="card-page">
      <h1
        ref={heading}
        tabIndex={-1}
        className="page-title mb-3.5 outline-none md:mb-6"
      >
        {t('title')}
      </h1>
      <div className="grid items-start gap-3.5 xl:grid-cols-[minmax(0,1fr)_400px] xl:gap-6">
        <div className="flex min-w-0 flex-col gap-3.5">
          {changes.error && <Alarm>{changes.error}</Alarm>}
          {problems > 0 && <Alarm>{t('problems', { count: problems })}</Alarm>}
          <div className="white-card py-1 md:py-1">
            <ul aria-busy={changes.busy}>
              {cart.items.map((item) => (
                <CartLine
                  key={item.variantId}
                  item={item}
                  locale={locale}
                  busy={changes.busy}
                  elsewhere={
                    fits && storesWith(fits, item.variantId, cart.locationId)
                  }
                  onStore={(storeId) => {
                    void changes.chooseStore(storeId);
                    // The button goes with the problem of the line.
                    heading.current?.focus({ preventScroll: true });
                  }}
                  onQty={(qty) => void changes.setQty(item.variantId, qty)}
                  onRemove={() => {
                    if (changes.busy) return;
                    void changes.remove(item.variantId);
                    // The button goes with its line.
                    heading.current?.focus({ preventScroll: true });
                  }}
                />
              ))}
            </ul>
          </div>
          <Link
            to="/$locale/products"
            params={{ locale }}
            className="self-start py-2.5 text-blue max-md:hidden"
          >
            {t('goOn')}
          </Link>
        </div>
        <div className="flex min-w-0 flex-col gap-3.5">
          <section className="white-card flex flex-col gap-3.5">
            <h2 className="card-title">{t('store')}</h2>
            <div>
              <label
                htmlFor={`${id}-store`}
                className="mb-1.5 block text-sm text-stone"
              >
                {t('storeHint')}
              </label>
              <SelectBox
                id={`${id}-store`}
                value={store?.id ?? ''}
                aria-invalid={storeIssue && !changes.store ? true : undefined}
                aria-describedby={storeIssue ? `${id}-store-error` : undefined}
                autoComplete="off"
                onChange={(event) =>
                  void changes.chooseStore(event.target.value)
                }
              >
                {!store && (
                  <option value="" disabled>
                    {t('chooseStore')}
                  </option>
                )}
                {stores.map(({ id: storeId, name }) => (
                  <option key={storeId} value={storeId}>
                    {storeLabel(name, fitOf(storeId))}
                  </option>
                ))}
              </SelectBox>
              {storeIssue && !changes.store && (
                <p
                  id={`${id}-store-error`}
                  className="mt-1.5 text-sm text-berry"
                >
                  {t(`issues.${storeIssue}`)}
                </p>
              )}
            </div>
            {fits && <WholeOrder cart={cart} fits={fits} />}
            {store && (
              <p className="text-sm text-stone">
                {store.address}
                {opening && (
                  <>
                    <br />
                    {opening.text}
                  </>
                )}
              </p>
            )}
          </section>
          <section className="white-card flex flex-col gap-[18px]">
            <h2 className="card-title">{t('summary')}</h2>
            <CartPromo
              coupon={cart.coupon}
              busy={changes.busy}
              onApply={changes.applyPromo}
              onRemove={() => void changes.removePromo()}
            />
            <Totals
              rows={[
                {
                  id: 'items',
                  label: t('itemTotal'),
                  value: cart.itemTotalText,
                },
                ...(cart.hasDiscount
                  ? [
                      {
                        id: 'promo',
                        label: t('promo.discount'),
                        value: cart.promoTotalText,
                        discount: true,
                      },
                    ]
                  : []),
              ]}
              label={t('total')}
              total={cart.totalText}
            />
            {next('h-[54px] max-md:hidden')}
            <p id={`${id}-hint`} className="text-sm text-stone empty:hidden">
              {hint}
            </p>
          </section>
        </div>
      </div>
      <div className="h-3.5 md:hidden" />
      <PhoneTotalBar label={t('total')} total={cart.totalText}>
        {next('h-[54px] px-2 text-base')}
      </PhoneTotalBar>
    </div>
  );
}

/** Where the whole order can be prepared, unless the chosen store can do it. */
function WholeOrder({ cart, fits }: { cart: CartWithCards; fits: StoreFit[] }) {
  const t = useTranslations('cart.fit');
  const sold = cart.items.filter(
    (item) => !item.issues.includes('not_available'),
  ).length;
  const whole = fits.filter((fit) => !fit.missing.length);
  if (!sold || whole.some((fit) => fit.id === cart.locationId)) return null;
  if (whole.length) {
    return (
      <p className="text-sm">
        {t('whole', { names: whole.map((fit) => fit.name).join(', ') })}
      </p>
    );
  }
  const closest = closestStore(fits, sold);
  return (
    <p className="text-sm">
      {t('nobody')}{' '}
      {closest &&
        t('closest', { name: closest.name, count: closest.missing.length })}
    </p>
  );
}
