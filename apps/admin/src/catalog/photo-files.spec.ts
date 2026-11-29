import { describe, expect, it } from 'vitest';
import { MAX_PHOTO_BYTES, moveId, photoFileProblem } from './photo-files';

describe('photoFileProblem', () => {
  it('accepts JPEG, PNG and WebP up to the limit', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
      expect(photoFileProblem({ type, size: MAX_PHOTO_BYTES })).toBeNull();
    }
  });

  it('refuses other types', () => {
    expect(photoFileProblem({ type: 'application/pdf', size: 10 })).toBe(
      'unsupportedImage',
    );
    expect(photoFileProblem({ type: '', size: 10 })).toBe('unsupportedImage');
    expect(photoFileProblem({ type: 'image/heic', size: 10 })).toBe(
      'unsupportedImage',
    );
  });

  it('refuses a file over the limit', () => {
    expect(
      photoFileProblem({ type: 'image/jpeg', size: MAX_PHOTO_BYTES + 1 }),
    ).toBe('imageTooLarge');
  });
});

describe('moveId', () => {
  it('swaps with the neighbour', () => {
    expect(moveId(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveId(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b']);
  });

  it('leaves the list when the move would leave it', () => {
    expect(moveId(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moveId(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });
});
