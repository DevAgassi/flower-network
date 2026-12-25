import sharp from 'sharp';
import { MEDIA_LIMITS, processImage } from './media-image.js';

/** A solid image of the given size and format. */
function image(
  width: number,
  height: number,
  format: 'jpeg' | 'png' | 'webp' | 'gif' | 'tiff',
) {
  return sharp({
    create: { width, height, channels: 3, background: '#c03050' },
  }).toFormat(format);
}

async function rejection(input: Buffer): Promise<unknown> {
  try {
    await processImage(input);
  } catch (error) {
    return error;
  }
  throw new Error('expected a rejection');
}

describe('processImage', () => {
  it('stores an upright WebP without EXIF (orientation and GPS dropped)', async () => {
    // 300×100 pixels with orientation 6: a viewer shows it 100×300.
    const input = await image(300, 100, 'jpeg')
      .withExif({
        IFD0: { Make: 'PhoneCam' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '50/1 27/1 0/1' },
      })
      // withExif cannot set the orientation tag; withMetadata can.
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const before = await sharp(input).metadata();
    expect(before.orientation).toBe(6);
    expect(before.exif?.includes('PhoneCam')).toBe(true);

    const result = await processImage(input);

    const meta = await sharp(result.data).metadata();
    expect(result.contentType).toBe('image/webp');
    expect(meta.format).toBe('webp');
    expect([result.width, result.height]).toEqual([100, 300]);
    expect([meta.width, meta.height]).toEqual([100, 300]);
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
  });

  it('fits a large image into the longest edge and never enlarges a small one', async () => {
    const large = await processImage(await image(4000, 3000, 'png').toBuffer());
    expect([large.width, large.height]).toEqual([MEDIA_LIMITS.maxEdge, 1536]);

    const small = await processImage(await image(64, 48, 'webp').toBuffer());
    expect([small.width, small.height]).toEqual([64, 48]);
  });

  it.each(['gif', 'tiff'] as const)(
    'refuses %s, detected from the bytes',
    async (format) => {
      const error = await rejection(await image(20, 20, format).toBuffer());
      expect(error).toMatchObject({ code: 'unsupported_image' });
    },
  );

  it('refuses a file that is not an image whatever its name', async () => {
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n');
    expect(await rejection(pdf)).toMatchObject({ code: 'unsupported_image' });
    expect(await rejection(Buffer.alloc(0))).toMatchObject({
      code: 'unsupported_image',
    });
  });

  it('refuses a truncated image', async () => {
    const jpeg = await image(400, 400, 'jpeg').toBuffer();
    const error = await rejection(jpeg.subarray(0, 200));
    expect(error).toMatchObject({ code: 'unsupported_image' });
  });

  it('refuses a file over the size limit before decoding it', async () => {
    const error = await rejection(Buffer.alloc(MEDIA_LIMITS.maxBytes + 1));
    expect(error).toMatchObject({ code: 'image_too_large', status: 400 });
  });

  it('refuses a decompression bomb by its header', async () => {
    // A tiny PNG whose header claims 20 000 × 20 000 pixels (400 MP).
    const png = await image(1, 1, 'png').toBuffer();
    const bomb = Buffer.from(png);
    bomb.writeUInt32BE(20_000, 16);
    bomb.writeUInt32BE(20_000, 20);
    expect(await rejection(bomb)).toMatchObject({
      code: 'image_too_large',
      status: 400,
    });
  });

  it('allows more pixels for JPEG than for PNG', async () => {
    // 7000 × 7000 = 49 MP: over the PNG limit, under the JPEG one.
    const png = await image(7000, 7000, 'png').toBuffer();
    expect(await rejection(png)).toMatchObject({ code: 'image_too_large' });
    const jpeg = await processImage(await image(7000, 7000, 'jpeg').toBuffer());
    expect(jpeg.width).toBe(MEDIA_LIMITS.maxEdge);
  });

  it('processes parallel uploads through the concurrency limit', async () => {
    const inputs = await Promise.all(
      [1, 2, 3, 4, 5].map((n) => image(10 * n, 10, 'png').toBuffer()),
    );
    const results = await Promise.all(inputs.map((i) => processImage(i)));
    expect(results.map((r) => r.width)).toEqual([10, 20, 30, 40, 50]);
  });
});
