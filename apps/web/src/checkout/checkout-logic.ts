// Pure helpers of the checkout (STF-03): API refusals -> codes, client-side
// validation, delivery slot grouping. No server-only imports, so unit tests
// can load this file.

/** Why the API refused to place the order, in terms the UI can show. */
export type CheckoutErrorCode =
  | 'cart_not_ready'
  | 'cart_changed'
  | 'no_delivery'
  | 'address_required'
  | 'out_of_zone'
  | 'below_minimum'
  | 'slot_required'
  | 'no_slots'
  | 'slot_unavailable'
  | 'anonymous_needs_recipient'
  | 'online_unavailable'
  | 'invalid'
  | 'unknown';

/** Known API messages (substrings) of a refused `POST /orders`, in match order. */
const REFUSALS: readonly [string, CheckoutErrorCode][] = [
  ['Cart is not ready for checkout', 'cart_not_ready'],
  ['Choose an active store first', 'cart_not_ready'],
  // The cart on the page is gone without an order: expired, or merged into the
  // account. An ordered one is not refused: the API answers with its order.
  ['Cart not found', 'cart_changed'],
  ['Insufficient stock', 'cart_not_ready'],
  ['This store does not deliver', 'no_delivery'],
  ['Courier delivery needs the delivery point', 'address_required'],
  ["outside the store's delivery zones", 'out_of_zone'],
  ['needs a goods total of at least', 'below_minimum'],
  ['Choose a delivery slot', 'slot_required'],
  ['This store has no delivery slots', 'no_slots'],
  ['No such delivery slot', 'slot_unavailable'],
  ['too soon to book', 'slot_unavailable'],
  ['has already started', 'slot_unavailable'],
  ['is full', 'slot_unavailable'],
  ['isAnonymous needs a recipient', 'anonymous_needs_recipient'],
  ['Online payment is not available', 'online_unavailable'],
];

/**
 * Maps a refused order (`400` or `409` with the API's message) to a code.
 * Unknown messages: `invalid` for a `400`, `unknown` otherwise. `apiCode` is
 * the machine-readable `code` of the answer, when it has one: a cart that is
 * no longer the one shown (IAM-07).
 */
export function checkoutErrorCode(
  status: number,
  message: string,
  apiCode?: string,
): CheckoutErrorCode {
  if (apiCode === 'CART_CHANGED') return 'cart_changed';
  const known = REFUSALS.find(([part]) => message.includes(part));
  if (known) return known[1];
  return status === 400 ? 'invalid' : 'unknown';
}

// ------------------------------------------------------------------ payment

/** How the customer pays (`orders.payment_method` of the API). */
export type PaymentMethod = 'online' | 'in_store';

/**
 * The payment methods to offer: those the API lists as available, and
 * `in_store` only for a pickup (a courier order is paid online, because the
 * recipient is usually not the buyer). Empty means the order cannot be placed.
 */
export function paymentOptions(
  shipment: 'pickup' | 'courier',
  available: readonly PaymentMethod[],
): PaymentMethod[] {
  return (['online', 'in_store'] as const).filter(
    (method) =>
      available.includes(method) &&
      (method === 'online' || shipment === 'pickup'),
  );
}

/** Online when offered, else in the store; null when nothing is offered. */
export function defaultPaymentMethod(
  options: readonly PaymentMethod[],
): PaymentMethod | null {
  if (options.includes('online')) return 'online';
  return options.includes('in_store') ? 'in_store' : null;
}

/**
 * The page a provider asks the browser to go to, or null when it is not an
 * acceptable URL: the value comes from outside, never navigate to
 * `javascript:`. Production builds accept `https:` only; development also
 * `http:` (a local fake provider).
 */
export function safeRedirectUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const { protocol } = new URL(url);
    if (protocol === 'https:') return url;
    return protocol === 'http:' && !import.meta.env.PROD ? url : null;
  } catch {
    return null;
  }
}

/** The order page as a customer sees it after the provider's page. */
export function paymentReturnPath(params: {
  locale: string;
  token: string;
}): string {
  const [locale, token] = [params.locale, params.token].map(encodeURIComponent);
  return `/${locale}/orders/${token}?payment=return`;
}

// ---------------------------------------------------------------- validation

/** The API's phone rule: digits, spaces, (), - and a leading +. */
export const PHONE_PATTERN = /^\+?[0-9 ()-]{5,31}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const MAX_NAME = 200;
export const MAX_ADDRESS = 500;
export const MAX_CARD_MESSAGE = 500;

export interface CheckoutForm {
  name: string;
  phone: string;
  email: string;
  method: 'pickup' | 'courier';
  /** What the payment step offers for `method`; empty blocks the order. */
  paymentOptions: readonly PaymentMethod[];
  address: string;
  point: { latitude: number; longitude: number } | null;
  slotStart: string | null;
  /** The store has delivery slots, so a courier order must pick one. */
  slotsRequired: boolean;
  hasRecipient: boolean;
  recipientName: string;
  recipientPhone: string;
  isAnonymous: boolean;
  cardMessage: string;
}

export type FieldError = 'required' | 'too_long' | 'invalid';
export type CheckoutField =
  | 'name'
  | 'phone'
  | 'email'
  | 'address'
  | 'point'
  | 'payment'
  | 'slot'
  | 'recipientName'
  | 'recipientPhone'
  | 'cardMessage';

function text(
  value: string,
  max: number,
  required = true,
): FieldError | undefined {
  const trimmed = value.trim();
  if (!trimmed) return required ? 'required' : undefined;
  return trimmed.length > max ? 'too_long' : undefined;
}

function phone(value: string): FieldError | undefined {
  const trimmed = value.trim();
  if (!trimmed) return 'required';
  return PHONE_PATTERN.test(trimmed) ? undefined : 'invalid';
}

/** A delivery address needs its text and its point on the map (also in the address book, IAM-06). */
export function validateAddress(entry: {
  address: string;
  point: CheckoutForm['point'];
}): Partial<Record<'address' | 'point', FieldError>> {
  const address = text(entry.address, MAX_ADDRESS);
  return {
    ...(address ? { address } : {}),
    ...(entry.point ? {} : { point: 'required' as const }),
  };
}

/** A recipient needs a name and a phone (also in the address book, IAM-06). */
export function validateRecipient(entry: {
  name: string;
  phone: string;
}): Partial<Record<'name' | 'phone', FieldError>> {
  const nameError = text(entry.name, MAX_NAME);
  const phoneError = phone(entry.phone);
  return {
    ...(nameError ? { name: nameError } : {}),
    ...(phoneError ? { phone: phoneError } : {}),
  };
}

/** Field -> error code for everything the form can already see is wrong; the API stays the judge. */
export function validateCheckout(
  form: CheckoutForm,
): Partial<Record<CheckoutField, FieldError>> {
  const errors: Partial<Record<CheckoutField, FieldError>> = {};
  const set = (field: CheckoutField, error: FieldError | undefined) => {
    if (error) errors[field] = error;
  };
  set('name', text(form.name, MAX_NAME));
  set('phone', phone(form.phone));
  const email = form.email.trim();
  if (email) {
    set(
      'email',
      email.length > 254 || !EMAIL_PATTERN.test(email) ? 'invalid' : undefined,
    );
  }
  if (form.paymentOptions.length === 0) errors.payment = 'required';
  if (form.method === 'courier') {
    Object.assign(errors, validateAddress(form));
    if (form.slotsRequired && !form.slotStart) errors.slot = 'required';
  }
  if (form.hasRecipient) {
    const recipient = validateRecipient({
      name: form.recipientName,
      phone: form.recipientPhone,
    });
    set('recipientName', recipient.name);
    set('recipientPhone', recipient.phone);
  }
  if (form.cardMessage.length > MAX_CARD_MESSAGE) {
    errors.cardMessage = 'too_long';
  }
  return errors;
}

// -------------------------------------------------------------------- slots

export interface RawSlot {
  startsAt: string;
  endsAt: string;
  available: boolean;
}

export interface SlotView {
  startsAt: string;
  available: boolean;
  /** Start–end in the network time zone, e.g. `10:00–12:00`. */
  label: string;
}

export interface SlotGroup {
  /** `YYYY-MM-DD` in the network time zone. */
  dateKey: string;
  /** The date in words, in the page locale. */
  dateText: string;
  slots: SlotView[];
}

/** `YYYY-MM-DD` of an instant in a time zone. */
function dateKeyOf(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

function timeOf(instant: Date, timeZone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
}

/** `10:00–12:00` in the time zone. */
export function slotRange(
  startsAt: string,
  endsAt: string,
  timeZone: string,
  locale: string,
): string {
  return `${timeOf(new Date(startsAt), timeZone, locale)}–${timeOf(new Date(endsAt), timeZone, locale)}`;
}

/** The day in words: `Today`, else `Mon, 5 May`. */
function dayText(
  instant: Date,
  timeZone: string,
  locale: string,
  now: Date,
): string {
  const text =
    dateKeyOf(instant, timeZone) === dateKeyOf(now, timeZone)
      ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
          0,
          'day',
        )
      : new Intl.DateTimeFormat(locale, {
          timeZone,
          weekday: 'short',
          day: 'numeric',
          month: 'long',
        }).format(instant);
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}

/** Date and time range of a slot for the order page, e.g. `Mon, 5 May, 10:00–12:00`. */
export function slotText(
  startsAt: string,
  endsAt: string,
  timeZone: string,
  locale: string,
  now: Date,
): string {
  return `${dayText(new Date(startsAt), timeZone, locale, now)}, ${slotRange(startsAt, endsAt, timeZone, locale)}`;
}

/** A moment as a text of its own, e.g. `Today, 18:00` or `Mon, 5 May, 18:00`. */
export function momentText(
  at: string,
  timeZone: string,
  locale: string,
  now: Date,
): string {
  const instant = new Date(at);
  return `${dayText(instant, timeZone, locale, now)}, ${timeOf(instant, timeZone, locale)}`;
}

/** A deadline inside a sentence: `18:00` when it is today, else `5 May, 18:00`. */
export function deadlineText(
  at: string,
  timeZone: string,
  locale: string,
  now: Date,
): string {
  const instant = new Date(at);
  const time = timeOf(instant, timeZone, locale);
  if (dateKeyOf(instant, timeZone) === dateKeyOf(now, timeZone)) return time;
  const day = new Intl.DateTimeFormat(locale, {
    timeZone,
    day: 'numeric',
    month: 'long',
  }).format(instant);
  return `${day}, ${time}`;
}

/** The day of a past order: `5 May`, with the year when it is not this year. */
export function pastDayText(
  at: string,
  timeZone: string,
  locale: string,
  now: Date,
): string {
  const instant = new Date(at);
  const year = (moment: Date) => dateKeyOf(moment, timeZone).slice(0, 4);
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    day: 'numeric',
    month: 'long',
    year: year(instant) === year(now) ? undefined : 'numeric',
  }).format(instant);
}

/** Moments one after another: the day only where it changes. */
export function timelineTexts(
  moments: readonly string[],
  timeZone: string,
  locale: string,
  now: Date,
): string[] {
  const days = moments.map((at) => dateKeyOf(new Date(at), timeZone));
  return moments.map((at, i) =>
    days[i] === days[i - 1]
      ? timeOf(new Date(at), timeZone, locale)
      : momentText(at, timeZone, locale, now),
  );
}

/**
 * Groups slots by calendar date in the network time zone, keeping the order
 * of the input (the API sends them by time). All text is made here, on the
 * server, so server and browser render the same.
 */
export function groupSlots(
  slots: readonly RawSlot[],
  timeZone: string,
  locale: string,
  now: Date,
): SlotGroup[] {
  const groups = new Map<string, SlotGroup>();
  for (const slot of slots) {
    const start = new Date(slot.startsAt);
    const dateKey = dateKeyOf(start, timeZone);
    let group = groups.get(dateKey);
    if (!group) {
      group = {
        dateKey,
        dateText: dayText(start, timeZone, locale, now),
        slots: [],
      };
      groups.set(dateKey, group);
    }
    group.slots.push({
      startsAt: slot.startsAt,
      available: slot.available,
      label: slotRange(slot.startsAt, slot.endsAt, timeZone, locale),
    });
  }
  return [...groups.values()];
}

/**
 * Total with delivery and the free-delivery discount (negative or zero) of a
 * rate. A promotion with free shipping takes the whole delivery cost, so the
 * total stays the goods total. Amounts are minor units.
 */
export function deliveryTotals(
  goodsTotal: string,
  cost: string,
  freeShipping: boolean,
): { discount: bigint; total: bigint } {
  const discount = freeShipping ? -BigInt(cost) : 0n;
  return { discount, total: BigInt(goodsTotal) + BigInt(cost) + discount };
}
