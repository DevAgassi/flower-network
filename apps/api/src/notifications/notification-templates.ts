import { formatMoney } from '@flower/i18n';
import { z } from 'zod';

/** A message: an id, the schema of its variables, texts in `messages/<locale>.json` under the id. */
export interface NotificationTemplate {
  /** Dotted id; the catalog holds `<id>.subject` and `<id>.body`. */
  readonly id: string;
  readonly variables: z.ZodType<Record<string, unknown>>;
  /**
   * Turns the validated raw variables into what the message sees: formatted
   * money and dates in the locale of the catalog being used. Pure. Without
   * it the message sees the raw variables.
   */
  display?(
    values: Record<string, unknown>,
    locale: string,
    /** The catalog of `locale`, for a label the display builds into a value. */
    messages: Record<string, unknown>,
  ): Record<string, unknown>;
  /**
   * Name of a URL variable. The HTML gets a button to it, the text part
   * `label: url`; the label is the catalog key `<id>.action` (required then).
   */
  readonly action?: string;
  /**
   * The template can go to a phone: the catalogs hold its short text,
   * `<id>.sms`. The text must not use a value a visitor typed (the contact
   * name): anyone could send their own words to any number. `daytime`
   * messages wait for the morning in the quiet hours; `anytime` ones answer
   * something that happens right now.
   */
  readonly phone?: 'anytime' | 'daytime';
}

const orderNumber = z.string().min(1).max(10);
const contactName = z.string().min(1).max(200);
const httpUrl = z.url({ protocol: /^https?$/ });
/** Whether `value` passes the URL check of the templates (http or https). */
export function isHttpUrl(value: string): boolean {
  return httpUrl.safeParse(value).success;
}
const isoDate = z.iso.datetime({ offset: true });
const minorUnits = z.string().regex(/^-?\d+$/);
const currency = z.string().regex(/^[A-Z]{3}$/);
const text = z.string().min(1).max(500);

/** An IANA time zone name that `Intl` knows. */
const timeZone = z.string().refine((zone) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}, 'must be an IANA time zone');

/** Variables of every order message. */
const orderCommon = {
  number: orderNumber,
  name: contactName,
  orderUrl: httpUrl,
};

/** A delivery window: both ends or none. */
const slot = {
  slotStart: isoDate.optional(),
  slotEnd: isoDate.optional(),
};
const slotTogether = (v: { slotStart?: string; slotEnd?: string }): boolean =>
  (v.slotStart === undefined) === (v.slotEnd === undefined);
const SLOT_MESSAGE = 'slotStart and slotEnd go together';

function dateTime(iso: string, locale: string, zone: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: zone,
  }).format(new Date(iso));
}

function timeOnly(iso: string, locale: string, zone: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeStyle: 'short',
    timeZone: zone,
  }).format(new Date(iso));
}

/** `hasSlot` and `window` display values of an optional delivery window. */
function slotDisplay(
  v: { slotStart?: string; slotEnd?: string; timeZone: string },
  locale: string,
): { hasSlot: 'yes' | 'no'; window: string } {
  if (v.slotStart === undefined || v.slotEnd === undefined) {
    return { hasSlot: 'no', window: '' };
  }
  return {
    hasSlot: 'yes',
    window: `${dateTime(v.slotStart, locale, v.timeZone)} - ${timeOnly(v.slotEnd, locale, v.timeZone)}`,
  };
}

const confirmedVariables = z
  .object({
    ...orderCommon,
    total: minorUnits,
    currency,
    method: z.enum(['pickup', 'courier']),
    storeName: text,
    storeAddress: text,
    ...slot,
    timeZone,
  })
  .strict()
  .refine(slotTogether, SLOT_MESSAGE);

const readyVariables = z
  .object({
    ...orderCommon,
    storeName: text,
    storeAddress: text,
    storePhone: z.string().max(32).nullable(),
    pickupUntil: isoDate,
    timeZone,
  })
  .strict();

/** Display values of the pickup messages (ready and reminder), in the catalog's locale. */
function readyDisplay(
  values: Record<string, unknown>,
  locale: string,
): Record<string, unknown> {
  const v = values as Of<typeof readyVariables>;
  return {
    ...v,
    storePhone: v.storePhone ?? '',
    hasPhone: v.storePhone ? 'yes' : 'no',
    pickupUntil: dateTime(v.pickupUntil, locale, v.timeZone),
  };
}

const inDeliveryVariables = z
  .object({ ...orderCommon, ...slot, timeZone })
  .strict()
  .refine(slotTogether, SLOT_MESSAGE);

const deliveredVariables = z.object(orderCommon).strict();

const cancelledVariables = z
  .object({ ...orderCommon, reason: z.enum(['unpaid', 'store']) })
  .strict();

const pickupExpiredVariables = z
  .object({ ...orderCommon, storeName: text })
  .strict();

/** A line of a fiscal receipt; the name of a delivery line is empty. */
const receiptLineVariables = z
  .object({
    name: z.string().max(500),
    quantity: z.number().int().positive(),
    amount: minorUnits,
  })
  .strict();

const fiscalReceiptVariables = z
  .object({
    ...orderCommon,
    fiscalNumber: text,
    registeredAt: isoDate,
    total: minorUnits,
    currency,
    lines: z.array(receiptLineVariables).min(1).max(200),
    receiptUrl: httpUrl.optional(),
    timeZone,
  })
  .strict();

/** The catalog key of the label of a delivery line. */
const DELIVERY_LABEL_KEY = ['order', 'fiscal_receipt', 'delivery'] as const;

/** Display values of a fiscal receipt (sale or return), in the catalog's locale. */
function fiscalReceiptDisplay(
  values: Record<string, unknown>,
  locale: string,
  messages: Record<string, unknown>,
): Record<string, unknown> {
  const v = values as Of<typeof fiscalReceiptVariables>;
  const label = DELIVERY_LABEL_KEY.reduce<unknown>(
    (node, key) => (node as Record<string, unknown> | undefined)?.[key],
    messages,
  );
  const delivery = typeof label === 'string' ? label : 'Delivery';
  const lines = v.lines
    .map(
      (line) =>
        `${line.name || delivery} × ${line.quantity}: ${formatMoney(line.amount, v.currency, locale)}`,
    )
    .join('\n');
  return {
    ...v,
    total: formatMoney(v.total, v.currency, locale),
    registeredAt: dateTime(v.registeredAt, locale, v.timeZone),
    lines,
    hasReceiptUrl: v.receiptUrl ? 'yes' : 'no',
    receiptUrl: v.receiptUrl ?? '',
  };
}

const signInLinkVariables = z
  .object({
    url: httpUrl,
    minutes: z.number().int().positive(),
  })
  .strict();

const contactChangedVariables = z
  .object({
    change: z.enum(['added', 'joined', 'removed']),
    contact: z.enum(['email', 'phone']),
    url: httpUrl,
  })
  .strict();

type Of<S extends z.ZodType> = z.infer<S>;

/** Defined in code, one per id. */
export const notificationTemplates = {
  'staff.test': {
    id: 'staff.test',
    phone: 'anytime',
    variables: z.object({ name: z.string().min(1).max(200) }).strict(),
  },
  'customer.sign_in_link': {
    id: 'customer.sign_in_link',
    // Only behind the captcha and the limits of the phone sign-in (IAM-05).
    phone: 'anytime',
    variables: signInLinkVariables,
    action: 'url',
  },
  'customer.contact_link': {
    id: 'customer.contact_link',
    // Behind the same captcha and limits as the sign-in link (IAM-09).
    phone: 'anytime',
    variables: signInLinkVariables,
    action: 'url',
  },
  'customer.contact_changed': {
    id: 'customer.contact_changed',
    variables: contactChangedVariables,
    action: 'url',
  },
  'order.confirmed': {
    id: 'order.confirmed',
    phone: 'anytime',
    variables: confirmedVariables,
    action: 'orderUrl',
    display: (values, locale) => {
      const v = values as Of<typeof confirmedVariables>;
      return {
        ...v,
        total: formatMoney(v.total, v.currency, locale),
        ...slotDisplay(v, locale),
      };
    },
  },
  'order.ready_for_pickup': {
    id: 'order.ready_for_pickup',
    phone: 'daytime',
    variables: readyVariables,
    action: 'orderUrl',
    display: readyDisplay,
  },
  'order.pickup_reminder': {
    id: 'order.pickup_reminder',
    phone: 'daytime',
    variables: readyVariables,
    action: 'orderUrl',
    display: readyDisplay,
  },
  'order.in_delivery': {
    id: 'order.in_delivery',
    phone: 'anytime',
    variables: inDeliveryVariables,
    action: 'orderUrl',
    display: (values, locale) => {
      const v = values as Of<typeof inDeliveryVariables>;
      return { ...v, ...slotDisplay(v, locale) };
    },
  },
  'order.delivered': {
    id: 'order.delivered',
    phone: 'anytime',
    variables: deliveredVariables,
    action: 'orderUrl',
  },
  'order.cancelled': {
    id: 'order.cancelled',
    phone: 'daytime',
    variables: cancelledVariables,
    action: 'orderUrl',
  },
  'order.pickup_expired': {
    id: 'order.pickup_expired',
    phone: 'daytime',
    variables: pickupExpiredVariables,
    action: 'orderUrl',
  },
  'order.fiscal_receipt': {
    id: 'order.fiscal_receipt',
    variables: fiscalReceiptVariables,
    action: 'orderUrl',
    display: fiscalReceiptDisplay,
  },
  'order.fiscal_return_receipt': {
    id: 'order.fiscal_return_receipt',
    variables: fiscalReceiptVariables,
    action: 'orderUrl',
    display: fiscalReceiptDisplay,
  },
} as const satisfies Record<string, NotificationTemplate>;

export type NotificationTemplateId = keyof typeof notificationTemplates;

/** Variables of template `T`. */
export type NotificationVariables<T extends NotificationTemplateId> = z.infer<
  (typeof notificationTemplates)[T]['variables']
>;

/** When the template may go to a phone; undefined when it has no phone text. */
export function phoneTiming(
  id: NotificationTemplateId,
): NotificationTemplate['phone'] {
  const template: NotificationTemplate = notificationTemplates[id];
  return template.phone;
}

export function isTemplateId(id: string): id is NotificationTemplateId {
  return Object.hasOwn(notificationTemplates, id);
}

/** Thrown for an unknown template or variables that do not match its schema. */
export class InvalidNotificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidNotificationError';
  }
}

/** The validated variables of `template`; throws `InvalidNotificationError`. */
export function parseVariables(
  template: string,
  variables: unknown,
): Record<string, unknown> {
  if (!isTemplateId(template)) {
    throw new InvalidNotificationError(`Unknown template "${template}"`);
  }
  const result = notificationTemplates[template].variables.safeParse(variables);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new InvalidNotificationError(
      `Invalid variables for "${template}": ${problems}`,
    );
  }
  return result.data;
}
