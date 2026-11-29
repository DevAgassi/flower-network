import sharp from 'sharp';

/** Side of the generated square; the API re-encodes it like any upload. */
const SIZE = 800;

/** FNV-1a: a small, stable string hash (the seed must not depend on `Math.random`). */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** HSL (h in degrees, s and l in 0..1) to 8-bit RGB. */
function hslToRgb(h: number, s: number, l: number) {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) =>
    Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
  return { r: channel(0), g: channel(8), b: channel(4) };
}

/** A soft colour derived from the product's slug: the same slug always gets the same one. */
export function placeholderColor(slug: string) {
  return hslToRgb(hash(slug) % 360, 0.45, 0.62);
}

/** A solid-colour JPEG for a product; no text, no randomness. */
export function placeholderPhoto(slug: string): Promise<Buffer> {
  return sharp({
    create: {
      width: SIZE,
      height: SIZE,
      channels: 3,
      background: placeholderColor(slug),
    },
  })
    .jpeg({ quality: 80 })
    .toBuffer();
}
