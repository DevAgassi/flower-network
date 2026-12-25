import { onUnauthorized } from './api';

/** Keys of the `errors` namespace that a catalog or location call can fail with. */
export type ApiError =
  | 'forbidden'
  | 'invalid'
  | 'notFound'
  | 'slugOrSkuTaken'
  | 'skuTaken'
  | 'slugTaken'
  | 'nameTaken'
  | 'optionInUse'
  | 'optionTypesConflict'
  | 'variantTaken'
  | 'usedInRecipe'
  | 'componentCannotBeKit'
  | 'supplierTaken'
  | 'couponCodeTaken'
  | 'couponCodeUsed'
  | 'documentNotDraft'
  | 'documentStatusChanged'
  | 'insufficientStock'
  | 'currencyLocked'
  | 'unsupportedImage'
  | 'imageTooLarge'
  | 'mediaLimitReached'
  | 'slotPassed'
  | 'saleRejected'
  | 'shiftNotOpen'
  | 'shiftAlreadyOpen'
  | 'shiftClosed'
  | 'insufficientCash'
  | 'cashRoundsToZero'
  | 'discountOverLimit'
  | 'couponNotApplicable'
  | 'saleTotalZero'
  | 'approverNotRecognized'
  | 'approverNotAllowed'
  | 'tooManyAttempts'
  | 'idempotencyKeyReused'
  | 'orderNotReturnable'
  | 'returnQtyExceeded'
  | 'notRestockable'
  | 'noSaleRecord'
  | 'refundLimitExceeded'
  | 'orderNotRefundable'
  | 'paymentNotRefundable'
  | 'returnNotReceived'
  | 'nothingToRefund'
  | 'refundUnavailable'
  | 'refundNotPending'
  | 'refundKeyReused'
  | 'refundOutcomeUnknown'
  | 'draftChanged'
  | 'slugLocked'
  | 'pageNotReady'
  | 'pageIsPublic'
  | 'mediaInUse'
  | 'storefrontUrlMissing'
  | 'invalidPublishAt'
  | 'slugReserved'
  | 'linkGone'
  | 'rubricInUse';

/** Errors a 409 can map to. */
export type ConflictError = Exclude<
  ApiError,
  | 'forbidden'
  | 'invalid'
  | 'notFound'
  | 'insufficientStock'
  | 'unsupportedImage'
  | 'imageTooLarge'
  | 'mediaLimitReached'
  | 'discountOverLimit'
  | 'approverNotRecognized'
  | 'approverNotAllowed'
  | 'tooManyAttempts'
  | 'returnQtyExceeded'
  | 'notRestockable'
  | 'noSaleRecord'
  | 'refundOutcomeUnknown'
  | 'invalidPublishAt'
  | 'slugReserved'
  | 'linkGone'
>;

/**
 * A line the stock cannot cover: what the location holds and what the document
 * asked for. A variant shortage sets `variantId`, a pinned-batch shortage
 * sets `batchId` (the API names no variant for it).
 */
export type Shortage = {
  variantId?: string;
  batchId?: string;
  available: number;
  requested: number;
};

export type Failure = {
  ok: false;
  error: ApiError;
  /** Set with `insufficientStock`: the lines that are short. */
  shortages?: Shortage[];
  /** Set with `returnQtyExceeded`: the order lines and the pieces still open for a return. */
  returnable?: { orderItemId: string; returnable: number; requested: number }[];
  /** Set with `notRestockable`: the order lines that cannot be restocked. */
  orderItemIds?: string[];
  /** Set with `refundLimitExceeded`: what can still be refunded, minor units. */
  refundable?: string;
  /** Set with `refundOutcomeUnknown`: the refund left pending, to resolve once the provider is checked. */
  refundId?: string;
  /** Set with `pageNotReady`: the places to fill. */
  problems?: PageProblem[];
};

/**
 * Maps a non-2xx API answer to a typed failure; anything unexpected throws
 * (route error screen). `conflict` is what a 409 means for this call; a call
 * the API documents no 409 for passes none, so an unexpected 409 throws.
 */
export function failure(response: Response, conflict?: ConflictError): Failure {
  onUnauthorized(response);
  switch (response.status) {
    case 400:
      return { ok: false, error: 'invalid' };
    case 403:
      return { ok: false, error: 'forbidden' };
    case 404:
      return { ok: false, error: 'notFound' };
    case 409:
      if (!conflict) throw new Error('API responded 409');
      return { ok: false, error: conflict };
    default:
      throw new Error(`API responded ${response.status}`);
  }
}

/** The part of an API error body that names short lines. */
type ShortageBody = {
  code?: string;
  items?: {
    variantId?: string;
    batchId?: string;
    available?: number;
    requested: number;
  }[];
};

/**
 * Like `failure`, for calls whose 409 may be `insufficient_stock` or
 * `insufficient_batch_stock` (ship, post): that answer becomes
 * `insufficientStock` with the short lines, any other 409 means `conflict`.
 */
export function stockFailure(
  response: Response,
  error: ShortageBody | undefined,
  conflict: ConflictError,
): Failure {
  if (
    response.status === 409 &&
    (error?.code === 'insufficient_stock' ||
      error?.code === 'insufficient_batch_stock')
  ) {
    const shortages = (error.items ?? []).flatMap((item): Shortage[] => {
      if (!item.variantId && !item.batchId) return [];
      return [
        {
          ...(item.variantId ? { variantId: item.variantId } : {}),
          ...(item.batchId ? { batchId: item.batchId } : {}),
          available: item.available ?? 0,
          requested: item.requested,
        },
      ];
    });
    return { ok: false, error: 'insufficientStock', shortages };
  }
  return failure(response, conflict);
}

/** Photo problems the API names with a `code` on a 400. */
const MEDIA_CODES: Record<string, ApiError> = {
  unsupported_image: 'unsupportedImage',
  image_too_large: 'imageTooLarge',
  media_limit_reached: 'mediaLimitReached',
};

/** Like `failure`, for photo calls: a 400 with a known `code` gets its own message. */
export function mediaFailure(
  response: Response,
  error: { code?: string } | undefined,
): Failure {
  const mapped =
    response.status === 400 &&
    error?.code &&
    Object.hasOwn(MEDIA_CODES, error.code)
      ? MEDIA_CODES[error.code]
      : undefined;
  if (mapped) return { ok: false, error: mapped };
  return failure(response);
}

/** The 409 codes of the content calls and the error each one stands for. */
const CONTENT_CONFLICTS: Record<string, ConflictError> = {
  draft_changed: 'draftChanged',
  slug_taken: 'slugTaken',
  slug_locked: 'slugLocked',
  page_not_ready: 'pageNotReady',
  page_is_public: 'pageIsPublic',
  media_in_use: 'mediaInUse',
  storefront_url_missing: 'storefrontUrlMissing',
  rubric_in_use: 'rubricInUse',
};

/** The same for the codes of a 400; any other one is `invalid`. */
const CONTENT_REFUSALS: Record<string, ApiError> = {
  invalid_publish_at: 'invalidPublishAt',
  reserved_slug: 'slugReserved',
  unknown_rubric: 'linkGone',
  unknown_tag: 'linkGone',
  unknown_category: 'linkGone',
  unknown_product: 'linkGone',
  unknown_article: 'linkGone',
  unknown_link: 'linkGone',
};

/** A place of a page that has to be filled before publishing. */
export type PageProblem = {
  /** Language of the version; null for the default one. */
  locale: string | null;
  /** Field of the content: `blocks.2.items.0.answer`. */
  path: string;
  blockId: string | null;
  /** `empty`, `unknown_category`, `placeholder`; the API may add others. */
  problem: string;
};

/**
 * Like `failure`, for the content calls: every 409 code above gets its own
 * message, `page_not_ready` with the places to fill, and so does a 400 with a
 * known code. A 409 with any other code throws.
 */
export function contentFailure(
  response: Response,
  error: { code?: string; problems?: PageProblem[] } | undefined,
): Failure {
  const code = error?.code;
  if (
    response.status === 400 &&
    code !== undefined &&
    Object.hasOwn(CONTENT_REFUSALS, code)
  ) {
    return { ok: false, error: CONTENT_REFUSALS[code] };
  }
  if (
    response.status === 409 &&
    code !== undefined &&
    Object.hasOwn(CONTENT_CONFLICTS, code)
  ) {
    return {
      ok: false,
      error: CONTENT_CONFLICTS[code],
      ...(error?.problems ? { problems: error.problems } : {}),
    };
  }
  return failure(response);
}

/** The part of an API error body that the return calls read. */
type ReturnErrorBody = {
  code?: string;
  items?: { orderItemId?: string; returnable?: number; requested: number }[];
  orderItemIds?: string[];
};

/**
 * Like `failure`, for the return calls: `order_not_returnable` (409),
 * `return_qty_exceeded` with the open pieces per line (409) and
 * `not_restockable` with the lines (400) and `no_sale_record` (409, broken
 * sale data) get their own messages; any other
 * 409 means `conflict`.
 */
export function returnFailure(
  response: Response,
  error: ReturnErrorBody | undefined,
  conflict: ConflictError,
): Failure {
  if (response.status === 409 && error?.code === 'order_not_returnable') {
    return { ok: false, error: 'orderNotReturnable' };
  }
  if (response.status === 409 && error?.code === 'return_qty_exceeded') {
    const returnable = (error.items ?? []).flatMap((item) =>
      item.orderItemId
        ? [
            {
              orderItemId: item.orderItemId,
              returnable: item.returnable ?? 0,
              requested: item.requested,
            },
          ]
        : [],
    );
    return { ok: false, error: 'returnQtyExceeded', returnable };
  }
  if (response.status === 409 && error?.code === 'no_sale_record') {
    return { ok: false, error: 'noSaleRecord' };
  }
  if (response.status === 400 && error?.code === 'not_restockable') {
    return {
      ok: false,
      error: 'notRestockable',
      orderItemIds: error.orderItemIds ?? [],
    };
  }
  return failure(response, conflict);
}

/**
 * Like `failure`, for closing a return without a refund: `return_not_received`
 * and `nothing_to_refund` (both 409) get their own messages.
 */
export function waiveFailure(
  response: Response,
  error: { code?: string } | undefined,
): Failure {
  if (response.status === 409 && error?.code === 'return_not_received') {
    return { ok: false, error: 'returnNotReceived' };
  }
  if (response.status === 409 && error?.code === 'nothing_to_refund') {
    return { ok: false, error: 'nothingToRefund' };
  }
  return failure(response, 'documentStatusChanged');
}

/** The 409 codes of the refund calls and the error each one stands for. */
const REFUND_CONFLICTS: Record<string, ConflictError> = {
  refund_limit_exceeded: 'refundLimitExceeded',
  order_not_refundable: 'orderNotRefundable',
  payment_not_refundable: 'paymentNotRefundable',
  return_not_received: 'returnNotReceived',
  refund_unavailable: 'refundUnavailable',
  refund_not_pending: 'refundNotPending',
  shift_not_open: 'shiftNotOpen',
  insufficient_cash: 'insufficientCash',
  cash_rounds_to_zero: 'cashRoundsToZero',
  idempotency_key_reused: 'refundKeyReused',
};

/** The part of an API error body that the refund calls read. */
type RefundErrorBody = {
  code?: string;
  refundable?: string;
  refundId?: string;
};

/**
 * Like `failure`, for the refund calls: every 409 code above gets its own
 * message (`refund_limit_exceeded` carries what is left to refund), and
 * `502 refund_outcome_unknown` means the refund is pending at the provider.
 * A 409 with any other code throws.
 */
export function refundFailure(
  response: Response,
  error: RefundErrorBody | undefined,
): Failure {
  if (response.status === 502 && error?.code === 'refund_outcome_unknown') {
    onUnauthorized(response);
    return {
      ok: false,
      error: 'refundOutcomeUnknown',
      ...(error.refundId ? { refundId: error.refundId } : {}),
    };
  }
  const code = error?.code;
  if (
    response.status === 409 &&
    code !== undefined &&
    Object.hasOwn(REFUND_CONFLICTS, code)
  ) {
    return {
      ok: false,
      error: REFUND_CONFLICTS[code],
      ...(error?.refundable !== undefined
        ? { refundable: error.refundable }
        : {}),
    };
  }
  return failure(response);
}
