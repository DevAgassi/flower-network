import type { ApiSchemas } from '@flower/api-client';
import { apiFailure } from '#/lib/api.server';
import { visitorApi } from '#/lib/visitor-api.server';
import { createServerFn } from '@tanstack/react-start';
import { setResponseHeader } from '@tanstack/react-start/server';
import { exactLocale } from '@flower/i18n';
import { z } from 'zod';
import {
  cartAccess,
  cartHeaders,
  dropCartToken,
  sessionEnded,
} from '#/cart/cart-access.server';
import { variantCards } from '#/catalog/variant-cards.server';
import type { OrderLine } from '#/components/order-lines';
import { getServerEnv } from '#/env.server';
import { moneyFormatter } from '#/i18n/money.server';
import { getNetworkSettings } from '#/i18n/network-settings';
import {
  type CheckoutErrorCode,
  type SlotGroup,
  checkoutErrorCode,
  deadlineText,
  deliveryTotals,
  groupSlots,
  momentText,
  safeRedirectUrl,
  slotText,
  timelineTexts,
} from './checkout-logic';
import { type OrderStep, orderSteps } from './order-steps';

// Server functions of the checkout and the order status page (STF-03).
// Money and dates are formatted here only (hydration lesson of STF-01). The
// cart and customer tokens stay in their httpOnly cookies; the order token is
// returned on purpose, it is the status link.

const api = () => visitorApi();

/** Attribution of the default (OpenStreetMap) tiles; also used for a custom URL. */
const MAP_ATTRIBUTION = '© OpenStreetMap contributors';

const localeInput = z.object({ locale: z.string().max(35) });

/** A supported locale for Intl; the input is untrusted. */
function contentLocale(locale: string): string {
  const env = getServerEnv();
  return exactLocale(locale, env.LOCALES) ?? env.DEFAULT_LOCALE;
}

function privateResponse(): void {
  setResponseHeader('Cache-Control', 'private, no-store');
}

/** Tiles and attribution of the delivery map. */
export const getMapConfig = createServerFn({ method: 'GET' }).handler(
  (): { tileUrl: string; attribution: string } => ({
    tileUrl: getServerEnv().MAP_TILE_URL,
    attribution: MAP_ATTRIBUTION,
  }),
);

// ----------------------------------------------------------------- shipping

type ApiShippingOption = ApiSchemas['ShippingOption'];

export type ShippingOptionView = ApiShippingOption & {
  costText: string | null;
  minOrderTotalText: string | null;
  /** Goods total of the cart plus this option's cost; null when unavailable. */
  totalWithDeliveryText: string | null;
  /** Free-delivery discount (negative); null when none applies. */
  freeDeliveryText: string | null;
  /** `distanceM` in kilometers, e.g. `12.3 km`; null when unknown. */
  distanceText: string | null;
};

/** `no_cart`: no cart, a gone one, an ended session or a cart without a store: the page goes back to the cart. */
export type ShippingOptionsResult =
  { status: 'ok'; options: ShippingOptionView[] } | { status: 'no_cart' };

export const getShippingOptions = createServerFn({ method: 'GET' })
  .validator(
    localeInput.extend({
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
    }),
  )
  .handler(async ({ data }): Promise<ShippingOptionsResult> => {
    privateResponse();
    const access = await cartAccess();
    if (!access) return { status: 'no_cart' };
    const hasPoint =
      data.latitude !== undefined && data.longitude !== undefined;
    const headers = cartHeaders(access);
    const [rates, cart] = await Promise.all([
      api().GET('/cart/shipping-rates', {
        params: {
          header: headers,
          query: hasPoint
            ? {
                latitude: String(data.latitude),
                longitude: String(data.longitude),
              }
            : {},
        },
      }),
      api().GET('/cart', { params: { header: headers } }),
    ]);
    if (
      [404, 409, 400].includes(rates.response.status) ||
      cart.response.status === 404 ||
      sessionEnded(access, rates.response.status) ||
      sessionEnded(access, cart.response.status)
    ) {
      return { status: 'no_cart' };
    }
    if (!rates.data) {
      throw apiFailure('/cart/shipping-rates', rates.response.status);
    }
    if (!cart.data) throw apiFailure('/cart', cart.response.status);
    const format = await moneyFormatter(data.locale);
    const km = new Intl.NumberFormat(contentLocale(data.locale), {
      style: 'unit',
      unit: 'kilometer',
      maximumFractionDigits: 1,
    });
    return {
      status: 'ok',
      options: rates.data.options.map((option) => ({
        ...option,
        costText: option.cost === null ? null : format(option.cost),
        minOrderTotalText:
          option.minOrderTotal === null ? null : format(option.minOrderTotal),
        distanceText:
          option.distanceM === null ? null : km.format(option.distanceM / 1000),
        ...deliveryTexts(option.cost, cart.data, format),
      })),
    };
  });

function deliveryTexts(
  cost: string | null,
  cart: ApiSchemas['Cart'],
  format: (amount: string) => string,
): Pick<ShippingOptionView, 'totalWithDeliveryText' | 'freeDeliveryText'> {
  if (cost === null) {
    return { totalWithDeliveryText: null, freeDeliveryText: null };
  }
  const free = cart.coupon?.status === 'applied' && cart.coupon.freeShipping;
  const { discount, total } = deliveryTotals(cart.total, cost, free);
  return {
    totalWithDeliveryText: format(total.toString()),
    freeDeliveryText: discount === 0n ? null : format(discount.toString()),
  };
}

// -------------------------------------------------------------------- slots

export type DeliverySlotsResult =
  { status: 'ok'; groups: SlotGroup[] } | { status: 'no_cart' };

export const getDeliverySlots = createServerFn({ method: 'GET' })
  .validator(localeInput)
  .handler(async ({ data }): Promise<DeliverySlotsResult> => {
    privateResponse();
    const access = await cartAccess();
    if (!access) return { status: 'no_cart' };
    const { data: body, response } = await api().GET('/cart/delivery-slots', {
      params: { header: cartHeaders(access) },
    });
    if (
      [404, 409, 400].includes(response.status) ||
      sessionEnded(access, response.status)
    ) {
      return { status: 'no_cart' };
    }
    if (!body) throw apiFailure('/cart/delivery-slots', response.status);
    const { timeZone } = await getNetworkSettings();
    return {
      status: 'ok',
      groups: groupSlots(
        body.slots,
        timeZone,
        contentLocale(data.locale),
        new Date(),
      ),
    };
  });

// ------------------------------------------------------------------ payment

/** The payment methods the API offers (`online` only with a provider). */
export const getPaymentMethods = createServerFn({ method: 'GET' }).handler(
  async (): Promise<('online' | 'in_store')[]> => {
    privateResponse();
    const { data, response } = await api().GET('/payments/methods');
    if (!data) throw apiFailure('/payments/methods', response.status);
    return data.methods;
  },
);

export type StartPaymentResult = {
  /** The attempt was accepted: completed, or waiting at the provider. */
  ok: boolean;
  /** Where the customer finishes the payment; null when none is needed. */
  redirectUrl: string | null;
};

/**
 * Starts the online payment of an order. A refusal (`409`, `502` ...) is not
 * an error for the page: it shows the order, which says what to do next.
 */
export const startPayment = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      token: z.string().min(1).max(200),
      provider: z.string().max(50).optional(),
      locale: z.string().max(35),
    }),
  )
  .handler(async ({ data }): Promise<StartPaymentResult> => {
    privateResponse();
    const { data: payment, response } = await api().POST(
      '/orders/guest/payments',
      {
        params: { header: { 'X-Order-Token': data.token } },
        body: { provider: data.provider, locale: data.locale },
      },
    );
    if (!payment) {
      if ([400, 404, 409, 502].includes(response.status)) {
        return { ok: false, redirectUrl: null };
      }
      throw apiFailure('/orders/guest/payments', response.status);
    }
    return {
      ok: payment.state !== 'failed',
      redirectUrl:
        payment.state === 'pending'
          ? safeRedirectUrl(payment.redirectUrl)
          : null,
    };
  });

// -------------------------------------------------------------------- order

const person = z.object({
  name: z.string().trim().min(1).max(200),
  phone: z.string().trim().min(1).max(40),
});

const extras = {
  recipient: person.optional(),
  cardMessage: z.string().max(500).optional(),
  isAnonymous: z.boolean().optional(),
};

const shipmentInput = z.discriminatedUnion('method', [
  z.object({ method: z.literal('pickup'), ...extras }),
  z.object({
    method: z.literal('courier'),
    address: z.string().trim().min(1).max(500),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    slotStart: z.iso.datetime().optional(),
    ...extras,
  }),
]);

export type PlaceOrderResult =
  | { ok: true; orderToken: string; paymentMethod: 'online' | 'in_store' }
  /** `signed_out`: the session of the account's cart has ended, sign in again. */
  | { ok: false; error: CheckoutErrorCode | 'signed_out'; message: string };

function messageOf(error: unknown): string {
  const message = (error as { message?: string | string[] } | undefined)
    ?.message;
  return Array.isArray(message) ? message.join('; ') : (message ?? '');
}

/**
 * Places the cart as an order: exactly the one the page showed, named by
 * `cart` (another device of the account may have changed it meanwhile). On
 * success the cookie of a guest cart is dropped and the order token (the
 * status link) is returned. Repeating it with the same `cart` returns the same
 * order.
 */
export const placeOrder = createServerFn({ method: 'POST' })
  .validator(
    localeInput.extend({
      cart: z.object({ id: z.uuid(), revision: z.string().min(1).max(100) }),
      contact: person.extend({ email: z.string().trim().max(254).optional() }),
      shipment: shipmentInput,
      paymentMethod: z.enum(['online', 'in_store']),
    }),
  )
  .handler(async ({ data }): Promise<PlaceOrderResult> => {
    privateResponse();
    const access = await cartAccess();
    if (!access) {
      return { ok: false, error: 'cart_changed', message: 'No cart' };
    }
    const { contact } = data;
    const {
      data: placed,
      response,
      error,
    } = await api().POST('/orders', {
      // The cart of an account makes an order of that account.
      params: { header: cartHeaders(access) },
      body: {
        cart: data.cart,
        contact: {
          name: contact.name,
          phone: contact.phone,
          ...(contact.email ? { email: contact.email } : {}),
        },
        shipment: data.shipment,
        paymentMethod: data.paymentMethod,
        locale: data.locale,
      },
    });
    if (placed) {
      if (access.kind === 'guest') dropCartToken();
      return {
        ok: true,
        orderToken: placed.token,
        paymentMethod: placed.order.paymentMethod,
      };
    }
    if (sessionEnded(access, response.status)) {
      return { ok: false, error: 'signed_out', message: messageOf(error) };
    }
    if ([400, 404, 409].includes(response.status)) {
      const message = messageOf(error);
      const { code } = (error ?? {}) as { code?: string };
      return {
        ok: false,
        error: checkoutErrorCode(response.status, message, code),
        message,
      };
    }
    throw apiFailure('/orders', response.status);
  });

// -------------------------------------------------------------- guest order

type ApiGuestOrder = ApiSchemas['GuestOrder'];

export type GuestOrderView = {
  number: string;
  state: ApiGuestOrder['state'];
  paymentState: ApiGuestOrder['paymentState'];
  shipmentState: ApiGuestOrder['shipmentState'];
  paymentMethod: ApiGuestOrder['paymentMethod'];
  /**
   * The order waits for its online payment: online, `placed`, not paid and
   * the deadline still ahead. The page offers "Pay now" only then.
   */
  awaitingPayment: boolean;
  /** The payment deadline in the network time zone; set while awaiting. */
  paymentDeadlineText: string | null;
  /**
   * Providers the customer may pay with, default first; filled only while
   * awaiting a payment. One button per provider when there are several.
   */
  paymentProviders: string[];
  steps: (Pick<OrderStep, 'state' | 'phase'> & {
    /** When, in the network time zone; null for a step ahead. */
    timeText: string | null;
  })[];
  store: { name: string; address: string } | null;
  method: ApiGuestOrder['shipment']['method'];
  /** Delivery slot in the network time zone; null without one. */
  slotText: string | null;
  /** Pickup deadline while the order is ready for pickup; null otherwise. */
  pickupByText: string | null;
  items: OrderLine[];
  adjustments: {
    label: string;
    sourceType: ApiGuestOrder['adjustments'][number]['sourceType'];
    amountText: string;
    /** Takes money off. */
    discount: boolean;
  }[];
  itemTotalText: string;
  /** Null when the delivery costs nothing. */
  shipmentTotalText: string | null;
  totalText: string;
};

/** The order of a status link; null when the token is unknown. */
export const getGuestOrder = createServerFn({ method: 'GET' })
  .validator(localeInput.extend({ token: z.string().min(1).max(200) }))
  .handler(async ({ data }): Promise<GuestOrderView | null> => {
    privateResponse();
    const { data: order, response } = await api().GET('/orders/guest', {
      params: { header: { 'X-Order-Token': data.token } },
    });
    if (response.status === 404 || response.status === 400) return null;
    if (!order) throw apiFailure('/orders/guest', response.status);
    const awaitingPayment =
      order.paymentMethod === 'online' &&
      order.state === 'placed' &&
      (order.paymentState === 'pending' || order.paymentState === 'failed') &&
      order.paymentExpiresAt !== null &&
      new Date(order.paymentExpiresAt) > new Date();
    const [format, settings, stores, methods, cards] = await Promise.all([
      moneyFormatter(data.locale),
      getNetworkSettings(),
      api().GET('/storefront/locations', {
        params: { query: { locale: data.locale } },
      }),
      awaitingPayment ? api().GET('/payments/methods') : undefined,
      variantCards(
        order.items.flatMap((item) => item.variantId ?? []),
        data.locale,
      ),
    ]);
    const store = stores.data?.items.find((s) => s.id === order.locationId);
    const { shipment, history } = order;
    const when = [
      settings.timeZone,
      contentLocale(data.locale),
      new Date(),
    ] as const;
    const times = timelineTexts(
      history.map((step) => step.at),
      ...when,
    );
    return {
      number: order.number,
      state: order.state,
      paymentState: order.paymentState,
      shipmentState: order.shipmentState,
      paymentMethod: order.paymentMethod,
      awaitingPayment,
      paymentDeadlineText:
        awaitingPayment && order.paymentExpiresAt
          ? deadlineText(order.paymentExpiresAt, ...when)
          : null,
      paymentProviders: awaitingPayment ? (methods?.data?.providers ?? []) : [],
      steps: orderSteps(
        // An order without a history still shows where it is.
        history.length ? history : [{ state: order.state, at: order.placedAt }],
        shipment.method,
      ).map(({ state, phase }, i) => ({
        state,
        phase,
        timeText: times[i] ?? null,
      })),
      store: store ? { name: store.name, address: store.address } : null,
      method: shipment.method,
      slotText:
        shipment.slotStart && shipment.slotEnd
          ? slotText(shipment.slotStart, shipment.slotEnd, ...when)
          : null,
      pickupByText:
        order.state === 'ready_for_pickup' && order.pickupExpiresAt
          ? momentText(order.pickupExpiresAt, ...when)
          : null,
      items: order.items.map((item) => ({
        id: item.id,
        // As it was sold, not as the product is called today.
        name: item.productName,
        qty: item.qty,
        totalText: format(item.total),
        card: (item.variantId && cards.get(item.variantId)) || null,
      })),
      adjustments: order.adjustments
        // The delivery cost is a line of its own.
        .filter((a) => a.sourceType !== 'shipping')
        .map((a) => ({
          label: a.label,
          sourceType: a.sourceType,
          amountText: format(a.amount),
          discount: BigInt(a.amount) < 0n,
        })),
      itemTotalText: format(order.itemTotal),
      shipmentTotalText:
        BigInt(shipment.cost) === 0n ? null : format(shipment.cost),
      totalText: format(order.total),
    };
  });
