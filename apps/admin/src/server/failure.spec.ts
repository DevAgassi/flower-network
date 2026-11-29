import { describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({ onUnauthorized: vi.fn() }));

const { failure, mediaFailure, stockFailure } = await import('./failure');

const variantId = '0198a0b0-0000-7000-8000-000000000001';
const status = (code: number) => new Response(null, { status: code });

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
