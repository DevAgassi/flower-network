import sharp from 'sharp';
import { placeholderColor, placeholderPhoto } from './placeholder-photo.js';

describe('placeholderColor', () => {
  it('is the same for the same slug', () => {
    expect(placeholderColor('red-roses')).toEqual(
      placeholderColor('red-roses'),
    );
  });

  it('differs between slugs', () => {
    const colors = new Set(
      ['red-roses', 'tulips', 'peonies', 'spring-bouquet', 'lilies'].map(
        (slug) => JSON.stringify(placeholderColor(slug)),
      ),
    );
    expect(colors.size).toBeGreaterThan(1);
  });

  it('stays within 8-bit channels', () => {
    for (const slug of ['a', 'b', 'c', 'red-roses', 'x'.repeat(100)]) {
      for (const value of Object.values(placeholderColor(slug))) {
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(255);
      }
    }
  });
});

describe('placeholderPhoto', () => {
  it('is a JPEG of the expected size', async () => {
    const meta = await sharp(await placeholderPhoto('red-roses')).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(800);
    expect(meta.height).toBe(800);
  });
});
