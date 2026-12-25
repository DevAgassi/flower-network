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
import {
  getAddressBook,
  saveAddress,
  saveRecipient,
} from '#/account/address-book.functions';
import {
  MAX_SAVED_ENTRIES,
  addressText,
  findSavedAddress,
  findSavedRecipient,
} from '#/account/address-book-logic';
import { useInvalidateCustomer } from '#/account/use-customer';
import { getCartWithCards, getStoreLocations } from '#/cart/cart.functions';
import { useInvalidateCart } from '#/cart/use-cart';
import { getNetworkClock } from '#/catalog/catalog.functions';
import { localeDataOf, siteOf, translatorOf } from '#/catalog/locale-data';
import {
  type CheckoutErrorCode,
  type CheckoutField,
  type FieldError as FieldErrorCode,
  MAX_ADDRESS,
  MAX_CARD_MESSAGE,
  MAX_NAME,
  type PaymentMethod,
  defaultPaymentMethod,
  paymentOptions,
  safeRedirectUrl,
  validateCheckout,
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
import type { MapPoint } from '#/checkout/delivery-map';
import { KeepInAccount } from '#/checkout/keep-in-account';
import { PointField } from '#/checkout/point-field';
import { SlotPicker } from '#/checkout/slot-picker';
import { Alarm } from '#/components/alarm';
import { buttonClass } from '#/components/button-class';
import { ChoiceBox } from '#/components/choice';
import {
  FieldError,
  SelectField,
  TextAreaField,
  TextField,
  Tick,
} from '#/components/form-field';
import { PinIcon, VanIcon } from '#/components/icons';
import { OrderLines } from '#/components/order-lines';
import { PhoneTotalBar } from '#/components/phone-bar';
import { StoreHoursTable, useNextOpening } from '#/components/store-hours';
import { Totals } from '#/components/totals';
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
      const cart = await getCartWithCards({ data });
      if (!cart || !cart.checkoutReady) throw toCart();
      const [stores, clock, options, slots, map, payments, customer, book] =
        await Promise.all([
          getStoreLocations({ data }),
          getNetworkClock(),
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
        clock,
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

/** Two fields next to each other, one under the other on a phone. */
const pairClass = 'grid gap-3.5 md:grid-cols-2';
const cardClass = 'white-card flex flex-col gap-3.5';

function Checkout() {
  const t = useTranslations('checkout');
  const tb = useTranslations('account.book');
  const { locale } = Route.useParams();
  const initial = Route.useLoaderData();
  const { cart, store, map, book } = initial;
  const router = useRouter();
  const navigate = useNavigate();
  const nextOpening = useNextOpening();
  const invalidateBadge = useInvalidateCart();
  const invalidateCustomer = useInvalidateCustomer();
  const readOptions = useServerFn(getShippingOptions);
  const readSlots = useServerFn(getDeliverySlots);
  const place = useServerFn(placeOrder);
  const pay = useServerFn(startPayment);
  const keepAddress = useServerFn(saveAddress);
  const keepRecipient = useServerFn(saveRecipient);

  const [options, setOptions] = useState<ShippingOptionView[]>(initial.options);
  const [groups, setGroups] = useState(initial.groups);
  const pickup = options.find((o) => o.method === 'pickup');
  const courier = options.find((o) => o.method === 'courier');
  const noDelivery = courier?.reason === 'no_delivery';
  const slotsRequired = groups.some((g) => g.slots.length > 0);

  // A signed-in customer's profile prefills the empty contact fields; all stay editable.
  const [name, setName] = useState(initial.customer?.name ?? '');
  const [phone, setPhone] = useState(initial.customer?.phone ?? '');
  const [email, setEmail] = useState(initial.customer?.email ?? '');
  // Delivery is the first choice, when it can be ordered at all.
  const [method, setMethod] = useState<'pickup' | 'courier'>(() =>
    courier &&
    !noDelivery &&
    initial.payments.includes('online') &&
    (!slotsRequired || groups.some((g) => g.slots.some((s) => s.available)))
      ? 'courier'
      : 'pickup',
  );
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
  const [keep, setKeep] = useState({ address: false, recipient: false });

  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<CheckoutField, FieldErrorCode>>
  >({});
  const [failure, setFailure] = useState<CheckoutErrorCode | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // The address book of a signed-in customer (IAM-06); null for a guest. An
  // entry only fills the fields: the order is placed with what they hold.
  const savedAddress = book && findSavedAddress(book.addresses, address, point);
  const savedRecipient =
    book && findSavedRecipient(book.recipients, recipientName, recipientPhone);

  const selected = method === 'courier' ? courier : pickup;
  const payOptions = paymentOptions(method, initial.payments);
  const payment =
    chosenPayment && payOptions.includes(chosenPayment)
      ? chosenPayment
      : defaultPaymentMethod(payOptions);
  // Delivery is paid online; without a provider a courier order cannot be placed.
  const onlineMissing = method === 'courier' && payOptions.length === 0;

  /** The customer is putting these fields right: they are not wrong any more. */
  function touch(...fields: CheckoutField[]) {
    setFieldErrors((errors) =>
      Object.fromEntries(
        Object.entries(errors).filter(
          ([field]) => !fields.includes(field as CheckoutField),
        ),
      ),
    );
    // Only the cart page helps against this one.
    setFailure((code) => (code === 'cart_not_ready' ? code : null));
  }

  /** What a text field needs besides its label. */
  const text = (
    field: CheckoutField,
    value: string,
    set: (value: string) => void,
  ) => {
    const code = fieldErrors[field];
    return {
      value,
      error: code && t(`fieldErrors.${code}`),
      onChange: (event: { target: { value: string } }) => {
        set(event.target.value);
        touch(field);
      },
    };
  };

  function pickAddress(id: string) {
    const entry = book?.addresses.find((a) => a.id === id);
    setAddress(entry?.address ?? '');
    setPoint(
      entry ? { latitude: entry.latitude, longitude: entry.longitude } : null,
    );
    touch('address', 'point');
  }

  function pickRecipient(id: string) {
    const entry = book?.recipients.find((r) => r.id === id);
    setRecipientName(entry?.name ?? '');
    setRecipientPhone(entry?.phone ?? '');
    touch('recipientName', 'recipientPhone');
  }

  function chooseMethod(next: 'pickup' | 'courier') {
    setMethod(next);
    touch('address', 'point', 'slot', 'payment');
  }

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

  // A form that was not accepted leads to the first place to put right.
  const form = useRef<HTMLFormElement>(null);
  const alarm = useRef<HTMLDivElement>(null);
  const [refusals, setRefusals] = useState(0);
  useEffect(() => {
    if (refusals === 0) return;
    const wrong = form.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"], [data-invalid]',
    );
    (wrong ?? alarm.current)?.focus();
  }, [refusals]);

  /**
   * Saves what the customer ticked. The order is placed already, so a failed
   * save changes nothing for it.
   */
  function saveToAccount(): Promise<unknown>[] {
    if (!book) return [];
    const saves: Promise<unknown>[] = [];
    if (
      method === 'courier' &&
      keep.address &&
      point &&
      !savedAddress &&
      book.addresses.length < MAX_SAVED_ENTRIES
    ) {
      saves.push(keepAddress({ data: { label: '', address, ...point } }));
    }
    if (
      hasRecipient &&
      keep.recipient &&
      !savedRecipient &&
      book.recipients.length < MAX_SAVED_ENTRIES
    ) {
      saves.push(
        keepRecipient({ data: { name: recipientName, phone: recipientPhone } }),
      );
    }
    return saves.map((save) => save.catch(() => null));
  }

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
    if (Object.keys(errors).length > 0 || !payment) {
      setRefusals((n) => n + 1);
      return;
    }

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
        const [started] = await Promise.all([
          // A failed start is not fatal: the status page offers "Pay now".
          result.paymentMethod === 'online'
            ? pay({ data: { token: result.orderToken, locale } }).catch(
                () => null,
              )
            : null,
          invalidateBadge(),
          ...saveToAccount(),
        ]);
        const url = safeRedirectUrl(started?.redirectUrl ?? null);
        if (url) {
          window.location.assign(url);
          return;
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
      if (result.error !== 'cart_not_ready') await refresh(point);
      setFailure(result.error);
      setRefusals((n) => n + 1);
    } catch {
      setFailure('unknown');
      setRefusals((n) => n + 1);
    } finally {
      setSubmitting(false);
    }
  }

  const courierReason =
    courier?.reason &&
    t(`courierReasons.${courier.reason}`, {
      distance: courier.distanceText ?? '',
      minimum: courier.minOrderTotalText ?? '',
    });
  const cost = (option: ShippingOptionView | undefined) =>
    option?.cost && BigInt(option.cost) === 0n ? t('free') : option?.costText;
  const courierCost = courier?.available ? cost(courier) : null;
  const pointMissing =
    fieldErrors.point !== undefined || failure === 'address_required';
  const slotError =
    failure === 'slot_unavailable' || failure === 'slot_required'
      ? t(`errors.${failure}`)
      : fieldErrors.slot
        ? t('slotRequired')
        : null;
  const opening = nextOpening(store.hours, initial.clock);
  const total = selected?.totalWithDeliveryText ?? cart.totalText;
  const submitButton = (className: string) => (
    <button
      type="submit"
      disabled={submitting}
      className={`${buttonClass.buy} h-[54px] ${className}`}
    >
      {submitting ? t('placing') : t('place')}
    </button>
  );

  return (
    <form
      ref={form}
      onSubmit={(event) => void submit(event)}
      noValidate
      className="card-page"
    >
      <h1 className="page-title mb-3.5 md:mb-6">{t('title')}</h1>
      <div className="grid items-start gap-3.5 xl:grid-cols-[minmax(0,1fr)_400px] xl:gap-6">
        <div className="flex min-w-0 flex-col gap-3.5">
          {(failure || Object.keys(fieldErrors).length > 0) && (
            <div
              ref={alarm}
              tabIndex={-1}
              className="scroll-my-24 outline-none"
            >
              <Alarm
                action={
                  failure === 'cart_not_ready' && (
                    <Link
                      to="/$locale/cart"
                      params={{ locale }}
                      className="font-medium text-blue"
                    >
                      {t('backToCart')}
                    </Link>
                  )
                }
              >
                {failure ? t(`errors.${failure}`) : t('fixFields')}
              </Alarm>
            </div>
          )}

          <section className={cardClass}>
            <h2 className="card-title">{t('contact')}</h2>
            <div className={pairClass}>
              <TextField
                label={t('name')}
                {...text('name', name, setName)}
                name="name"
                autoComplete="name"
                maxLength={MAX_NAME}
              />
              <TextField
                label={t('phone')}
                {...text('phone', phone, setPhone)}
                type="tel"
                name="phone"
                autoComplete="tel"
                maxLength={31}
              />
            </div>
            <TextField
              label={t('email')}
              hint={t('emailHint')}
              {...text('email', email, setEmail)}
              type="email"
              name="email"
              autoComplete="email"
              maxLength={254}
            />
          </section>

          <section className={cardClass}>
            <h2 id="checkout-method" className="card-title">
              {t('method')}
            </h2>
            <div
              role="radiogroup"
              aria-labelledby="checkout-method"
              className={pairClass}
            >
              <ChoiceBox
                name="method"
                title={t('courier')}
                icon={<VanIcon />}
                note={
                  noDelivery
                    ? courierReason
                    : slotsRequired
                      ? t('courierNote')
                      : t('courierNoteNoTime')
                }
                right={courierCost}
                disabled={!courier || noDelivery}
                checked={method === 'courier'}
                onChange={() => chooseMethod('courier')}
              />
              <ChoiceBox
                name="method"
                title={t('pickup')}
                icon={<PinIcon />}
                note={[store.name, opening?.text].filter(Boolean).join(' · ')}
                right={cost(pickup) ?? t('free')}
                checked={method === 'pickup'}
                onChange={() => chooseMethod('pickup')}
              />
            </div>
            {method === 'courier' ? (
              <>
                {book && book.addresses.length > 0 && (
                  <SelectField
                    label={tb('savedAddress')}
                    value={savedAddress?.id ?? ''}
                    onChange={(event) => pickAddress(event.target.value)}
                    autoComplete="off"
                  >
                    <option value="">{tb('newAddress')}</option>
                    {book.addresses.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {addressText(entry)}
                      </option>
                    ))}
                  </SelectField>
                )}
                <TextField
                  label={t('address')}
                  {...text('address', address, setAddress)}
                  name="address"
                  autoComplete="street-address"
                  maxLength={MAX_ADDRESS}
                />
                <PointField
                  center={{
                    latitude: store.latitude,
                    longitude: store.longitude,
                  }}
                  storeName={store.name}
                  point={point}
                  onChange={(next) => {
                    setPoint(next);
                    touch('point');
                  }}
                  map={map}
                  missing={pointMissing}
                >
                  <p
                    role="status"
                    className={`mt-1.5 empty:hidden ${courierCost ? 'font-medium' : point ? 'text-berry' : 'text-sm text-stone'}`}
                  >
                    {courierCost
                      ? t('deliveryCost', { cost: courierCost })
                      : !pointMissing && courierReason}
                  </p>
                </PointField>
                {book && (
                  <KeepInAccount
                    saved={Boolean(savedAddress)}
                    count={book.addresses.length}
                    checked={keep.address}
                    onChange={(checked) =>
                      setKeep((k) => ({ ...k, address: checked }))
                    }
                  />
                )}
                {slotsRequired && (
                  <SlotPicker
                    groups={groups}
                    chosen={slotStart}
                    onChoose={(startsAt) => {
                      setSlotStart(startsAt);
                      touch('slot');
                    }}
                    error={slotError}
                  />
                )}
              </>
            ) : (
              <div className="flex gap-3.5 rounded-control bg-sky p-4">
                <span className="flex flex-none text-blue *:size-6">
                  <PinIcon />
                </span>
                <div className="flex min-w-0 flex-col gap-2">
                  <p>
                    <span className="font-medium">{store.name}</span>
                    <span className="block text-stone">{store.address}</span>
                  </p>
                  <StoreHoursTable hours={store.hours} />
                  <Link
                    to="/$locale/cart"
                    params={{ locale }}
                    className="self-start py-1 text-blue"
                  >
                    {t('changeStore')}
                  </Link>
                </div>
              </div>
            )}
          </section>

          <section className={cardClass}>
            <h2 className="card-title">{t('gift')}</h2>
            <Tick
              label={t('someoneElse')}
              checked={hasRecipient}
              onChange={(event) => {
                setHasRecipient(event.target.checked);
                if (!event.target.checked) setIsAnonymous(false);
                touch('recipientName', 'recipientPhone');
              }}
            />
            {hasRecipient && (
              <>
                {book && book.recipients.length > 0 && (
                  <SelectField
                    label={tb('savedRecipient')}
                    value={savedRecipient?.id ?? ''}
                    onChange={(event) => pickRecipient(event.target.value)}
                    autoComplete="off"
                  >
                    <option value="">{tb('newRecipient')}</option>
                    {book.recipients.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}, {entry.phone}
                      </option>
                    ))}
                  </SelectField>
                )}
                <div className={pairClass}>
                  <TextField
                    label={t('recipientName')}
                    {...text('recipientName', recipientName, setRecipientName)}
                    autoComplete="off"
                    maxLength={MAX_NAME}
                  />
                  <TextField
                    label={t('recipientPhone')}
                    {...text(
                      'recipientPhone',
                      recipientPhone,
                      setRecipientPhone,
                    )}
                    type="tel"
                    autoComplete="off"
                    maxLength={31}
                  />
                </div>
                {book && (
                  <KeepInAccount
                    saved={Boolean(savedRecipient)}
                    count={book.recipients.length}
                    checked={keep.recipient}
                    onChange={(checked) =>
                      setKeep((k) => ({ ...k, recipient: checked }))
                    }
                  />
                )}
                <Tick
                  label={t('anonymous')}
                  checked={isAnonymous}
                  onChange={(event) => setIsAnonymous(event.target.checked)}
                />
              </>
            )}
            <TextAreaField
              label={t('cardMessage')}
              {...text('cardMessage', cardMessage, setCardMessage)}
              hint={
                <span className="block text-right">
                  {t('cardCounter', {
                    count: cardMessage.length,
                    max: MAX_CARD_MESSAGE,
                  })}
                </span>
              }
              maxLength={MAX_CARD_MESSAGE}
              rows={3}
            />
          </section>

          <section
            aria-labelledby="checkout-payment"
            tabIndex={-1}
            data-invalid={fieldErrors.payment ? true : undefined}
            className={`${cardClass} scroll-my-24 outline-none`}
          >
            <h2 id="checkout-payment" className="card-title">
              {t('payment')}
            </h2>
            {payOptions.length > 0 && (
              <div
                role="radiogroup"
                aria-labelledby="checkout-payment"
                className="grid gap-3.5"
              >
                {payOptions.includes('online') && (
                  <ChoiceBox
                    name="payment"
                    title={t('payOnline')}
                    note={t('payOnlineNote')}
                    checked={payment === 'online'}
                    onChange={() => setChosenPayment('online')}
                  />
                )}
                {payOptions.includes('in_store') && (
                  <ChoiceBox
                    name="payment"
                    title={t('payInStore')}
                    note={t('payInStoreNote')}
                    checked={payment === 'in_store'}
                    onChange={() => setChosenPayment('in_store')}
                  />
                )}
              </div>
            )}
            {onlineMissing ? (
              <FieldError>{t('deliveryNeedsOnline')}</FieldError>
            ) : (
              method === 'courier' &&
              initial.payments.includes('in_store') && (
                <p className="text-sm text-stone">{t('payInStorePickup')}</p>
              )
            )}
          </section>
        </div>

        <section className="white-card flex flex-col gap-[18px] xl:sticky xl:top-6">
          <h2 className="card-title">{t('summary')}</h2>
          <OrderLines
            lines={cart.items.map((item) => ({
              id: item.variantId,
              name: item.card?.productName ?? item.productName,
              qty: item.qty,
              totalText: item.totalText,
              card: item.card,
            }))}
          />
          <div className="border-t border-line pt-4">
            <Totals
              rows={[
                {
                  id: 'items',
                  label: t('itemTotal'),
                  value: cart.itemTotalText,
                },
                ...(cart.coupon?.status === 'applied' && cart.hasDiscount
                  ? [
                      {
                        id: 'promo',
                        label: t('promo', { code: cart.coupon.code }),
                        value: cart.promoTotalText,
                        discount: true,
                      },
                    ]
                  : []),
                {
                  id: 'delivery',
                  label: t('delivery'),
                  value: cost(selected) ?? '—',
                },
                ...(selected?.freeDeliveryText && cart.coupon
                  ? [
                      {
                        id: 'free-delivery',
                        label: t('freeDelivery', { code: cart.coupon.code }),
                        value: selected.freeDeliveryText,
                        discount: true,
                      },
                    ]
                  : []),
              ]}
              label={t('total')}
              total={total}
            />
          </div>
          {submitButton('max-md:hidden')}
          <Link
            to="/$locale/cart"
            params={{ locale }}
            className="self-center py-2.5 text-blue"
          >
            {t('backToCart')}
          </Link>
        </section>
      </div>
      <div className="h-3.5 md:hidden" />
      <PhoneTotalBar label={t('total')} total={total}>
        {submitButton('px-2 text-base')}
      </PhoneTotalBar>
    </form>
  );
}
