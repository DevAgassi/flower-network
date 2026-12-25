import { describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({ onUnauthorized: vi.fn() }));

const {
  contentFailure,
  failure,
  mediaFailure,
  refundFailure,
  returnFailure,
  stockFailure,
  waiveFailure,
} = await import('./failure');

const variantId = '0198a0b0-0000-7000-8000-000000000001';
const status = (code: number) => new Response(null, { status: code });

describe('contentFailure', () => {
  it('gives every conflict its own error and keeps the places to fill', () => {
    const problems = [
      { locale: null, path: 'title', blockId: null, problem: 'empty' },
    ];
    expect(
      contentFailure(status(409), { code: 'page_not_ready', problems }),
    ).toEqual({ ok: false, error: 'pageNotReady', problems });
    expect(contentFailure(status(409), { code: 'draft_changed' })).toEqual({
      ok: false,
      error: 'draftChanged',
    });
    expect(() => contentFailure(status(409), { code: 'other' })).toThrow(
      'API responded 409',
    );
  });

  it.each([
    ['invalid_publish_at', 'invalidPublishAt'],
    ['reserved_slug', 'slugReserved'],
    ['unknown_tag', 'linkGone'],
    ['unknown_article', 'linkGone'],
  ])('maps the 400 code %s to %s', (code, error) => {
    expect(contentFailure(status(400), { code })).toEqual({ ok: false, error });
  });

  it('calls any other 400 bad input', () => {
    expect(contentFailure(status(409), { code: 'rubric_in_use' })).toEqual({
      ok: false,
      error: 'rubricInUse',
    });
    expect(contentFailure(status(400), { code: 'toString' })).toEqual({
      ok: false,
      error: 'invalid',
    });
    expect(contentFailure(status(400), undefined)).toEqual({
      ok: false,
      error: 'invalid',
    });
  });
});

describe('stockFailure', () => {
  it('maps insufficient_stock to the short lines', () => {
    expect(
      stockFailure(
        status(409),
        {
          code: 'insufficient_stock',
          items: [
            { variantId, available: 12, requested: 50 },
            { available: 0, requested: 1 },
          ],
        },
        'documentNotDraft',
      ),
    ).toEqual({
      ok: false,
      error: 'insufficientStock',
      shortages: [{ variantId, available: 12, requested: 50 }],
    });
  });

  it('keeps the batch of an insufficient_batch_stock line', () => {
    const batchId = '0198a0b0-0000-7000-8000-0000000000b1';
    expect(
      stockFailure(
        status(409),
        {
          code: 'insufficient_batch_stock',
          items: [{ batchId, available: 3, requested: 5 }],
        },
        'documentNotDraft',
      ),
    ).toEqual({
      ok: false,
      error: 'insufficientStock',
      shortages: [{ batchId, available: 3, requested: 5 }],
    });
  });

  it('tolerates a body without items', () => {
    expect(
      stockFailure(
        status(409),
        { code: 'insufficient_stock' },
        'documentNotDraft',
      ),
    ).toEqual({ ok: false, error: 'insufficientStock', shortages: [] });
  });

  it('maps any other 409 to the conflict of the call', () => {
    expect(
      stockFailure(status(409), { code: 'other' }, 'documentNotDraft'),
    ).toEqual({ ok: false, error: 'documentNotDraft' });
    expect(stockFailure(status(409), undefined, 'documentNotDraft')).toEqual({
      ok: false,
      error: 'documentNotDraft',
    });
  });

  it('delegates other statuses to failure', () => {
    expect(stockFailure(status(400), undefined, 'documentNotDraft')).toEqual(
      failure(status(400)),
    );
    expect(() =>
      stockFailure(status(500), undefined, 'documentNotDraft'),
    ).toThrow();
  });
});

describe('mediaFailure', () => {
  it('maps the photo codes of a 400', () => {
    expect(mediaFailure(status(400), { code: 'unsupported_image' })).toEqual({
      ok: false,
      error: 'unsupportedImage',
    });
    expect(mediaFailure(status(400), { code: 'image_too_large' })).toEqual({
      ok: false,
      error: 'imageTooLarge',
    });
    expect(mediaFailure(status(400), { code: 'media_limit_reached' })).toEqual({
      ok: false,
      error: 'mediaLimitReached',
    });
  });

  it('falls back to the generic mapping', () => {
    expect(mediaFailure(status(400), undefined)).toEqual({
      ok: false,
      error: 'invalid',
    });
    expect(mediaFailure(status(404), { code: 'unsupported_image' })).toEqual({
      ok: false,
      error: 'notFound',
    });
  });
});

describe('returnFailure', () => {
  const orderItemId = '0198a0b0-0000-7000-8000-0000000000c1';

  it('maps an order that cannot take returns', () => {
    expect(
      returnFailure(
        status(409),
        { code: 'order_not_returnable' },
        'documentStatusChanged',
      ),
    ).toEqual({ ok: false, error: 'orderNotReturnable' });
  });

  it('keeps the open pieces of each line', () => {
    expect(
      returnFailure(
        status(409),
        {
          code: 'return_qty_exceeded',
          items: [
            { orderItemId, returnable: 1, requested: 3 },
            { requested: 1 },
          ],
        },
        'documentStatusChanged',
      ),
    ).toEqual({
      ok: false,
      error: 'returnQtyExceeded',
      returnable: [{ orderItemId, returnable: 1, requested: 3 }],
    });
  });

  it('names the lines that cannot be restocked', () => {
    expect(
      returnFailure(
        status(400),
        { code: 'not_restockable', orderItemIds: [orderItemId] },
        'documentStatusChanged',
      ),
    ).toEqual({
      ok: false,
      error: 'notRestockable',
      orderItemIds: [orderItemId],
    });
  });

  it('reports lines without a sale record', () => {
    expect(
      returnFailure(
        status(409),
        { code: 'no_sale_record', orderItemIds: [orderItemId] },
        'documentStatusChanged',
      ),
    ).toEqual({ ok: false, error: 'noSaleRecord' });
  });

  it('treats any other 409 as the given conflict', () => {
    expect(
      returnFailure(status(409), undefined, 'documentStatusChanged'),
    ).toEqual({
      ok: false,
      error: 'documentStatusChanged',
    });
  });
});

describe('refundFailure', () => {
  it('keeps what is left to refund with refund_limit_exceeded', () => {
    expect(
      refundFailure(status(409), {
        code: 'refund_limit_exceeded',
        refundable: '4500',
      }),
    ).toEqual({ ok: false, error: 'refundLimitExceeded', refundable: '4500' });
  });

  it.each([
    ['order_not_refundable', 'orderNotRefundable'],
    ['payment_not_refundable', 'paymentNotRefundable'],
    ['return_not_received', 'returnNotReceived'],
    ['refund_unavailable', 'refundUnavailable'],
    ['refund_not_pending', 'refundNotPending'],
    ['shift_not_open', 'shiftNotOpen'],
    ['insufficient_cash', 'insufficientCash'],
    ['idempotency_key_reused', 'refundKeyReused'],
  ])('maps the 409 code %s to %s', (code, error) => {
    expect(refundFailure(status(409), { code })).toEqual({ ok: false, error });
  });

  it('maps 502 refund_outcome_unknown to the pending refund', () => {
    expect(
      refundFailure(status(502), {
        code: 'refund_outcome_unknown',
        refundId: variantId,
      }),
    ).toEqual({
      ok: false,
      error: 'refundOutcomeUnknown',
      refundId: variantId,
    });
  });

  it('maps a 400 and a 403 like any call', () => {
    expect(refundFailure(status(400), undefined)).toEqual({
      ok: false,
      error: 'invalid',
    });
    expect(refundFailure(status(403), undefined)).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });

  it('throws on a 409 with an unknown code', () => {
    expect(() => refundFailure(status(409), { code: 'other' })).toThrow();
  });
});

describe('waiveFailure', () => {
  it.each([
    ['return_not_received', 'returnNotReceived'],
    ['nothing_to_refund', 'nothingToRefund'],
  ])('maps the 409 code %s to %s', (code, error) => {
    expect(waiveFailure(status(409), { code })).toEqual({ ok: false, error });
  });

  it('maps a 400 without a note to invalid and an unknown 409 to a changed document', () => {
    expect(waiveFailure(status(400), undefined)).toEqual({
      ok: false,
      error: 'invalid',
    });
    expect(waiveFailure(status(409), { code: 'other' })).toEqual({
      ok: false,
      error: 'documentStatusChanged',
    });
  });
});
