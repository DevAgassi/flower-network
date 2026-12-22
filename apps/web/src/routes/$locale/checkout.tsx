import {
  Link,
  createFileRoute,
  redirect,
  useNavigate,
  useRouter,
} from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { getCustomer } from '#/account/account.functions';
import { SaveToAccount } from '#/account/address-book';
import {
  getAddressBook,
  saveAddress,
  saveRecipient,
} from '#/account/address-book.functions';
import {
  addressText,
  findSavedAddress,
  findSavedRecipient,
  withEntry,
} from '#/account/address-book-logic';
import { useInvalidateCustomer } from '#/account/use-customer';
import { getCart, getStoreLocations } from '#/cart/cart.functions';
import { useInvalidateCart } from '#/cart/use-cart';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import {
  type CheckoutErrorCode,
  type CheckoutField,
  type FieldError,
  MAX_CARD_MESSAGE,
  type PaymentMethod,
  defaultPaymentMethod,
  paymentOptions,
  safeRedirectUrl,
  validateAddress,
  validateCheckout,
  validateRecipient,
} from '#/checkout/checkout-logic';
import {
  type ShippingOptionView,
  getDeliverySlots,
  getMapConfig,
  getPaymentMethods,
  getShippingOptions,
  placeOrder,
  startPayment,
} from '#/checkout/checkout.functions';
import { DeliveryMap, type MapPoint } from '#/checkout/delivery-map';
import { seoHead } from '#/seo/seo';

/** Checkout: `/{locale}/checkout`; back to the cart when it cannot be ordered. */
export const Route = createFileRoute('/$locale/checkout')({
  loader: {
    // Never the data of the last visit: the fields start from it, and it may
    // belong to a customer who has signed out since.
    staleReloadMode: 'blocking',
    handler: async ({ params }) => {
      const { locale } = params;
      const toCart = () =>
        redirect({ to: '/$locale/cart', params: { locale } });
      const data = { locale };
      const cart = await getCart({ data });
      if (!cart || !cart.checkoutReady) throw toCart();
      const [stores, options, slots, map, payments, customer, book] =
        await Promise.all([
          getStoreLocations({ data }),
          getShippingOptions({ data }),
          getDeliverySlots({ data }),
          getMapConfig(),
          getPaymentMethods(),
          getCustomer(),
          // Ordering works without the saved entries.
          getAddressBook().catch(() => null),
        ]);
      const store = stores.find((s) => s.id === cart.locationId);
      if (!store || options.status !== 'ok' || slots.status !== 'ok') {
        throw toCart();
      }
      return {
        cart,
        store,
        options: options.options,
        groups: slots.groups,
        map,
        payments,
        customer,
        book,
      };
    },
  },
  head: ({ matches }) => {
    const data = localeDataOf(matches);
    if (!data) return {};
    const t = translatorOf(data);
    return seoHead(siteOf(data), {
      title: `${t('checkout.title')} · ${t('meta.title')}`,
      noindex: true,
    });
  },
  component: Checkout,
});

const inputClass = 'mt-1 w-full rounded border px-3 py-2';

function Checkout() {
  const t = useTranslations('checkout');
  const { locale } = Route.useParams();
  const initial = Route.useLoaderData();
  const { cart, store, map } = initial;
  const router = useRouter();
  const navigate = useNavigate();
  const invalidateBadge = useInvalidateCart();
  const invalidateCustomer = useInvalidateCustomer();
  const readOptions = useServerFn(getShippingOptions);
  const readSlots = useServerFn(getDeliverySlots);
  const place = useServerFn(placeOrder);
  const pay = useServerFn(startPayment);
  const keepAddress = useServerFn(saveAddress);
  const keepRecipient = useServerFn(saveRecipient);
  const tb = useTranslations('account.book');

  // A signed-in customer's profile prefills the empty contact fields; all stay editable.
  const [name, setName] = useState(initial.customer?.name ?? '');
  const [phone, setPhone] = useState(initial.customer?.phone ?? '');
  const [email, setEmail] = useState(initial.customer?.email ?? '');
  const [method, setMethod] = useState<'pickup' | 'courier'>('pickup');
  const [address, setAddress] = useState('');
  const [point, setPoint] = useState<MapPoint | null>(null);
  const [slotStart, setSlotStart] = useState<string | null>(null);
  const [hasRecipient, setHasRecipient] = useState(false);
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [cardMessage, setCardMessage] = useState('');
  const [chosenPayment, setChosenPayment] = useState<PaymentMethod | null>(
    null,
  );

  const [options, setOptions] = useState<ShippingOptionView[]>(initial.options);
  const [groups, setGroups] = useState(initial.groups);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<CheckoutField, FieldError>>
  >({});
  const [failure, setFailure] = useState<CheckoutErrorCode | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // The address book of a signed-in customer (IAM-06); null for a guest. An
  // entry only fills the fields: the order is placed with what they hold.
  const [book, setBook] = useState(initial.book);
  const savedAddress = book && findSavedAddress(book.addresses, address, point);
  const savedRecipient =
    book && findSavedRecipient(book.recipients, recipientName, recipientPhone);

  function pickAddress(id: string) {
    const entry = book?.addresses.find((a) => a.id === id);
    setAddress(entry?.address ?? '');
    setPoint(
      entry ? { latitude: entry.latitude, longitude: entry.longitude } : null,
    );
    setFieldErrors((e) => ({ ...e, address: undefined, point: undefined }));
  }

  function pickRecipient(id: string) {
    const entry = book?.recipients.find((r) => r.id === id);
    setRecipientName(entry?.name ?? '');
    setRecipientPhone(entry?.phone ?? '');
    setFieldErrors((e) => ({
      ...e,
      recipientName: undefined,
      recipientPhone: undefined,
    }));
  }

  /** Saves the typed address; null when it is not complete yet. */
  async function addAddress() {
    const errors = validateAddress({ address, point });
    setFieldErrors((e) => ({
      ...e,
      address: errors.address,
      point: errors.point,
    }));
    if (errors.address || !point) return null;
    const result = await keepAddress({
      data: { label: '', address, ...point },
    });
    if (result.ok) {
      const { entry } = result;
      setBook((b) => b && { ...b, addresses: withEntry(b.addresses, entry) });
      // An equal entry may be written differently: show it as it is saved.
      setAddress((typed) => (typed === address ? entry.address : typed));
    }
    return result;
  }

  /** Saves the typed recipient; null when it is not complete yet. */
  async function addRecipient() {
    const errors = validateRecipient({
      name: recipientName,
      phone: recipientPhone,
    });
    setFieldErrors((e) => ({
      ...e,
      recipientName: errors.name,
      recipientPhone: errors.phone,
    }));
    if (errors.name || errors.phone) return null;
    const result = await keepRecipient({
      data: { name: recipientName, phone: recipientPhone },
    });
    if (result.ok) {
      const { entry } = result;
      setBook((b) => b && { ...b, recipients: withEntry(b.recipients, entry) });
      setRecipientName((typed) =>
        typed === recipientName ? entry.name : typed,
      );
      setRecipientPhone((typed) =>
        typed === recipientPhone ? entry.phone : typed,
      );
    }
    return result;
  }

  const pickup = options.find((o) => o.method === 'pickup');
  const courier = options.find((o) => o.method === 'courier');
  const noDelivery = courier?.reason === 'no_delivery';
  const slotsRequired = groups.some((g) => g.slots.length > 0);
  const noFreeSlots =
    slotsRequired && !groups.some((g) => g.slots.some((s) => s.available));
  const selected = method === 'courier' ? courier : pickup;
  const payOptions = paymentOptions(method, initial.payments);
  const payment =
    chosenPayment && payOptions.includes(chosenPayment)
      ? chosenPayment
      : defaultPaymentMethod(payOptions);
  // Delivery is paid online; without a provider a courier order cannot be placed.
  const onlineMissing = method === 'courier' && payOptions.length === 0;

  // Only the latest rates request may update the options.
  const latest = useRef(0);

  function applyOptions(next: ShippingOptionView[]) {
    setOptions(next);
    if (next.find((o) => o.method === 'courier')?.reason === 'no_delivery') {
      setMethod('pickup');
    }
  }

  /** Re-reads the delivery cost for a point, and the slots. */
  async function refresh(at: MapPoint | null) {
    const id = ++latest.current;
    const [rates, slots] = await Promise.all([
      readOptions({
        data: { locale, latitude: at?.latitude, longitude: at?.longitude },
      }),
      readSlots({ data: { locale } }),
    ]);
    if (rates.status !== 'ok' || slots.status !== 'ok') {
      await navigate({ to: '/$locale/cart', params: { locale } });
      return;
    }
    if (id === latest.current) applyOptions(rates.options);
    setGroups(slots.groups);
    setSlotStart((chosen) =>
      slots.groups.some((g) =>
        g.slots.some((s) => s.startsAt === chosen && s.available),
      )
        ? chosen
        : null,
    );
  }

  // Every point change re-reads the rates, after a short pause.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    // Without a point (a saved address was deselected) the cost is unknown again.
    let cancelled = false;
    const timer = setTimeout(() => {
      const id = ++latest.current;
      void readOptions({
        data: {
          locale,
          latitude: point?.latitude,
          longitude: point?.longitude,
        },
      }).then((rates) => {
        if (cancelled || id !== latest.current) return;
        if (rates.status !== 'ok') {
          void navigate({ to: '/$locale/cart', params: { locale } });
        } else {
          applyOptions(rates.options);
        }
      });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [point, locale, readOptions, navigate]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    const errors = validateCheckout({
      name,
      phone,
      email,
      method,
      paymentOptions: payOptions,
      address,
      point,
      slotStart,
      slotsRequired,
      hasRecipient,
      recipientName,
      recipientPhone,
      isAnonymous,
      cardMessage,
    });
    setFieldErrors(errors);
    setFailure(null);
    if (Object.keys(errors).length > 0 || !payment) return;

    const recipient = hasRecipient
      ? { name: recipientName.trim(), phone: recipientPhone.trim() }
      : undefined;
    const extras = {
      ...(recipient ? { recipient, isAnonymous } : {}),
      ...(cardMessage.trim() ? { cardMessage } : {}),
    };
    setSubmitting(true);
    try {
      const result = await place({
        data: {
          locale,
          // The cart on the screen: the API refuses another one.
          cart: { id: cart.id, revision: cart.revision },
          contact: {
            name: name.trim(),
            phone: phone.trim(),
            email: email.trim() || undefined,
          },
          shipment:
            method === 'courier' && point
              ? {
                  method: 'courier',
                  address: address.trim(),
                  latitude: point.latitude,
                  longitude: point.longitude,
                  ...(slotStart ? { slotStart } : {}),
                  ...extras,
                }
              : { method: 'pickup', ...extras },
          paymentMethod: payment,
        },
      });
      if (result.ok) {
        await invalidateBadge();
        if (result.paymentMethod === 'online') {
          // A failed start is not fatal: the status page offers "Pay now".
          const started = await pay({
            data: { token: result.orderToken, locale },
          }).catch(() => null);
          const url = safeRedirectUrl(started?.redirectUrl ?? null);
          if (url) {
            window.location.assign(url);
            return;
          }
        }
        await navigate({
          to: '/$locale/orders/$token',
          params: { locale, token: result.orderToken },
        });
        return;
      }
      if (result.error === 'signed_out') {
        await Promise.all([invalidateBadge(), invalidateCustomer()]);
        await navigate({
          to: '/$locale/account/sign-in',
          params: { locale },
          search: { redirect: `/${locale}/checkout` },
        });
        return;
      }
      if (result.error === 'cart_changed') {
        // Show the cart as it is now; the customer agrees to it by pressing
        // the button again. The loader leaves for the cart page when it can
        // no longer be ordered.
        await Promise.all([router.invalidate(), invalidateBadge()]);
      }
      setFailure(result.error);
      if (result.error !== 'cart_not_ready') await refresh(point);
    } catch {
      setFailure('unknown');
    } finally {
      setSubmitting(false);
    }
  }

  const errorText = (field: CheckoutField) => {
    const code = fieldErrors[field];
    if (!code) return null;
    const text =
      field === 'point'
        ? t('pointRequired')
        : field === 'slot'
          ? t('slotRequired')
          : t(`fieldErrors.${code}`);
    return (
      <span role="alert" className="text-sm text-red-700">
        {text}
      </span>
    );
  };

  const courierNote = () => {
    if (!courier) return null;
    if (courier.available && courier.costText) {
      return t('deliveryCost', { cost: courier.costText });
    }
    if (!courier.reason) return null;
    return t(`courierReasons.${courier.reason}`, {
      distance: courier.distanceText ?? '',
      minimum: courier.minOrderTotalText ?? '',
    });
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate>
      <h1 className="text-3xl font-bold">{t('title')}</h1>
      {failure && (
        <div
          role="alert"
          className="mt-4 rounded border border-red-300 p-3 text-red-700"
        >
          {t(`errors.${failure}`)}{' '}
          {failure === 'cart_not_ready' && (
            <Link
              to="/$locale/cart"
              params={{ locale }}
              className="font-medium underline"
            >
              {t('backToCart')}
            </Link>
          )}
        </div>
      )}

      <fieldset className="mt-6 space-y-3">
        <legend className="text-xl font-semibold">{t('contact')}</legend>
        <label className="block">
          {t('name')}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            maxLength={200}
            className={inputClass}
          />
          {errorText('name')}
        </label>
        <label className="block">
          {t('phone')}
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            autoComplete="tel"
            maxLength={31}
            className={inputClass}
          />
          {errorText('phone')}
        </label>
        <label className="block">
          {t('email')}
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            maxLength={254}
            className={inputClass}
          />
          {errorText('email')}
        </label>
      </fieldset>

      <fieldset className="mt-6 space-y-3">
        <legend className="text-xl font-semibold">{t('method')}</legend>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name="method"
            checked={method === 'pickup'}
            onChange={() => setMethod('pickup')}
            className="mt-1"
          />
          <span>
            {t('pickup')} · {pickup?.costText ?? t('free')}
            <span className="block text-sm text-neutral-600">
              {store.name}, {store.address}
            </span>
            <PickupHours hours={store.hours} />
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name="method"
            checked={method === 'courier'}
            disabled={noDelivery}
            onChange={() => setMethod('courier')}
            className="mt-1"
          />
          <span>
            {t('courier')}
            <span className="block text-sm text-neutral-600">
              {courierNote()}
            </span>
          </span>
        </label>
      </fieldset>

      {method === 'courier' && (
        <section className="mt-6 space-y-4">
          {book && book.addresses.length > 0 && (
            <label className="block">
              {tb('savedAddress')}
              <select
                value={savedAddress?.id ?? ''}
                onChange={(e) => pickAddress(e.target.value)}
                className={inputClass}
              >
                <option value="">{tb('newAddress')}</option>
                {book.addresses.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {addressText(entry)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block">
            {t('address')}
            <textarea
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              maxLength={500}
              rows={2}
              autoComplete="street-address"
              className={inputClass}
            />
            {errorText('address')}
          </label>
          <div>
            <p className="mb-2 text-sm text-neutral-600">{t('mapHint')}</p>
            <DeliveryMap
              center={{ latitude: store.latitude, longitude: store.longitude }}
              storeName={store.name}
              point={point}
              onPointChange={setPoint}
              tileUrl={map.tileUrl}
              attribution={map.attribution}
              label={t('mapLabel')}
            />
            {errorText('point')}
          </div>
          {book &&
            (savedAddress ? (
              <p role="status" className="text-sm text-neutral-600">
                {tb('inAccount')}
              </p>
            ) : (
              <SaveToAccount onSave={addAddress} />
            ))}
          {slotsRequired && (
            <fieldset>
              <legend className="font-semibold">{t('slot')}</legend>
              {groups.map((group) => (
                <div key={group.dateKey} className="mt-2">
                  <p className="text-sm font-medium">{group.dateText}</p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {group.slots.map((slot) => (
                      <button
                        key={slot.startsAt}
                        type="button"
                        disabled={!slot.available}
                        aria-pressed={slotStart === slot.startsAt}
                        onClick={() => setSlotStart(slot.startsAt)}
                        className="rounded border px-3 py-1 disabled:line-through disabled:opacity-40 aria-pressed:bg-neutral-900 aria-pressed:text-white"
                      >
                        {slot.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {noFreeSlots && (
                <p role="alert" className="mt-2 text-sm text-red-700">
                  {t('noFreeSlots')}
                </p>
              )}
              {errorText('slot')}
            </fieldset>
          )}
        </section>
      )}

      <fieldset className="mt-6 space-y-3">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={hasRecipient}
            onChange={(e) => {
              setHasRecipient(e.target.checked);
              if (!e.target.checked) setIsAnonymous(false);
            }}
          />
          {t('someoneElse')}
        </label>
        {hasRecipient && (
          <>
            {book && book.recipients.length > 0 && (
              <label className="block">
                {tb('savedRecipient')}
                <select
                  value={savedRecipient?.id ?? ''}
                  onChange={(e) => pickRecipient(e.target.value)}
                  className={inputClass}
                >
                  <option value="">{tb('newRecipient')}</option>
                  {book.recipients.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}, {entry.phone}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block">
              {t('recipientName')}
              <input
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                maxLength={200}
                className={inputClass}
              />
              {errorText('recipientName')}
            </label>
            <label className="block">
              {t('recipientPhone')}
              <input
                type="tel"
                value={recipientPhone}
                onChange={(e) => setRecipientPhone(e.target.value)}
                maxLength={31}
                className={inputClass}
              />
              {errorText('recipientPhone')}
            </label>
            {book &&
              (savedRecipient ? (
                <p role="status" className="text-sm text-neutral-600">
                  {tb('inAccount')}
                </p>
              ) : (
                <SaveToAccount onSave={addRecipient} />
              ))}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={isAnonymous}
                onChange={(e) => setIsAnonymous(e.target.checked)}
              />
              {t('anonymous')}
            </label>
          </>
        )}
        <label className="block">
          {t('cardMessage')}
          <textarea
            value={cardMessage}
            onChange={(e) => setCardMessage(e.target.value)}
            maxLength={MAX_CARD_MESSAGE}
            rows={3}
            className={inputClass}
          />
          <span className="block text-right text-xs text-neutral-500">
            {t('cardCounter', {
              count: cardMessage.length,
              max: MAX_CARD_MESSAGE,
            })}
          </span>
        </label>
      </fieldset>

      <fieldset className="mt-6 space-y-3">
        <legend className="text-xl font-semibold">{t('payment')}</legend>
        {payOptions.includes('online') && (
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="payment"
              checked={payment === 'online'}
              onChange={() => setChosenPayment('online')}
              className="mt-1"
            />
            <span>{t('payOnline')}</span>
          </label>
        )}
        {payOptions.includes('in_store') && (
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="payment"
              checked={payment === 'in_store'}
              onChange={() => setChosenPayment('in_store')}
              className="mt-1"
            />
            <span>{t('payInStore')}</span>
          </label>
        )}
        {onlineMissing && (
          <p role="alert" className="text-sm text-red-700">
            {t('deliveryNeedsOnline')}
          </p>
        )}
      </fieldset>

      <section className="mt-6 max-w-sm">
        <h2 className="text-xl font-semibold">{t('summary')}</h2>
        <dl className="mt-2 space-y-1">
          <div className="flex justify-between">
            <dt>{t('itemTotal')}</dt>
            <dd>{cart.itemTotalText}</dd>
          </div>
          {cart.coupon?.status === 'applied' && (
            <div className="flex justify-between">
              <dt>{t('promo', { code: cart.coupon.code })}</dt>
              <dd>{cart.hasDiscount ? cart.promoTotalText : '—'}</dd>
            </div>
          )}
          <div className="flex justify-between">
            <dt>{t('delivery')}</dt>
            <dd>{selected?.costText ?? '—'}</dd>
          </div>
          {selected?.freeDeliveryText && cart.coupon && (
            <div className="flex justify-between">
              <dt>{t('freeDelivery', { code: cart.coupon.code })}</dt>
              <dd>{selected.freeDeliveryText}</dd>
            </div>
          )}
          <div className="flex justify-between text-lg font-bold">
            <dt>{t('total')}</dt>
            <dd>{selected?.totalWithDeliveryText ?? cart.totalText}</dd>
          </div>
        </dl>
      </section>

      <button
        type="submit"
        disabled={
          submitting || onlineMissing || (method === 'courier' && noFreeSlots)
        }
        className="mt-6 rounded bg-neutral-900 px-5 py-2 text-white disabled:opacity-40"
      >
        {submitting ? t('placing') : t('place')}
      </button>
      <button
        type="button"
        onClick={() =>
          void router.navigate({ to: '/$locale/cart', params: { locale } })
        }
        className="ml-3 underline"
      >
        {t('backToCart')}
      </button>
    </form>
  );
}

function PickupHours({
  hours,
}: {
  hours: { weekday: number; opensAt: string; closesAt: string }[];
}) {
  const t = useTranslations('checkout');
  const tw = useTranslations('weekday');
  if (hours.length === 0) return null;
  return (
    <span className="mt-1 block text-xs text-neutral-600">
      {t('hours')}:{' '}
      {hours
        .map(
          (h) => `${tw(String(h.weekday) as '1')} ${h.opensAt}–${h.closesAt}`,
        )
        .join(', ')}
    </span>
  );
}
