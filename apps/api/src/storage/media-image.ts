import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';

/** Limits of uploaded photos: products (CAT-05), taxons, content pages. */
export const MEDIA_LIMITS = {
  /** Size of an uploaded file; phone photos are 3–12 MB. */
  maxBytes: 15 * 1024 * 1024,
  /**
   * Decoded size, by format; stops decompression bombs. JPEG is decoded
   * already shrunk (libjpeg shrink-on-load), so a 100 MP photo costs little;
   * PNG and WebP decode at full size (4 bytes a pixel), so they get less.
   */
  maxInputPixels: { jpeg: 100_000_000, png: 40_000_000, webp: 40_000_000 },
  /** Images decoded at the same time in one process; bounds peak memory. */
  concurrency: 2,
  /** Longest edge of the stored image. */
  maxEdge: 2048,
  /** The same for a taxon photo: it is shown in a tile, never full screen. */
  taxonMaxEdge: 1200,
  /** Photos per product. */
  perProduct: 20,
  /** Photos per content page (CNT-01), used in its blocks or not. */
  perContentPage: 100,
  /** WebP quality of the stored image. */
  quality: 82,
} as const;

type AcceptedFormat = keyof typeof MEDIA_LIMITS.maxInputPixels;

/** Formats accepted as input, detected from the bytes (never from the name). */
function isAccepted(format: string | undefined): format is AcceptedFormat {
  return (
    format !== undefined && Object.hasOwn(MEDIA_LIMITS.maxInputPixels, format)
  );
}

let running = 0;
const waiting: (() => void)[] = [];

/** Runs `work` when fewer than MEDIA_LIMITS.concurrency images are in work. */
async function limited<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MEDIA_LIMITS.concurrency) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running += 1;
  }
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    // The slot passes straight to the next waiter, or is freed.
    if (next) next();
    else running -= 1;
  }
}

export type MediaProblem =
  'unsupported_image' | 'image_too_large' | 'media_limit_reached';

/** `400` with a machine-readable `code` the admin translates. */
export class MediaRejectedException extends BadRequestException {
  constructor(
    readonly code: MediaProblem,
    message: string,
  ) {
    super({ statusCode: 400, error: 'Bad Request', message, code });
  }
}

export interface ProcessedImage {
  data: Buffer;
  contentType: 'image/webp';
  width: number;
  height: number;
}

const tooManyPixels = () =>
  new MediaRejectedException(
    'image_too_large',
    'The image has too many pixels',
  );

const unsupported = () =>
  new MediaRejectedException(
    'unsupported_image',
    'The file is not a JPEG, PNG or WebP image',
  );

/**
 * Turns an uploaded file into the stored image: checks the real format and
 * the limits, applies the EXIF orientation, fits it into maxEdge × maxEdge
 * (never enlarges) and encodes WebP. Metadata (EXIF with GPS, XMP, ICC) is
 * not copied: sharp drops it unless asked to keep it.
 */
export function processImage(
  input: Buffer,
  maxEdge: number = MEDIA_LIMITS.maxEdge,
): Promise<ProcessedImage> {
  return limited(() => convert(input, maxEdge));
}

async function convert(
  input: Buffer,
  maxEdge: number,
): Promise<ProcessedImage> {
  if (input.length === 0) throw unsupported();
  if (input.length > MEDIA_LIMITS.maxBytes) {
    throw new MediaRejectedException(
      'image_too_large',
      `The file is larger than ${MEDIA_LIMITS.maxBytes / 1024 / 1024} MB`,
    );
  }
  // Reads the header only, so a bomb is caught before it is decoded.
  const meta = await sharp(input, { limitInputPixels: false })
    .metadata()
    .catch(() => {
      throw unsupported();
    });
  if (!isAccepted(meta.format)) throw unsupported();
  const maxPixels = MEDIA_LIMITS.maxInputPixels[meta.format];
  if ((meta.width ?? 0) * (meta.height ?? 0) > maxPixels) throw tooManyPixels();
  const options = {
    limitInputPixels: maxPixels,
    // Only the first frame of an animated WebP / PNG is kept.
    pages: 1,
  };
  try {
    const { data, info } = await sharp(input, options)
      .autoOrient()
      .resize({
        width: maxEdge,
        height: maxEdge,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: MEDIA_LIMITS.quality })
      .toBuffer({ resolveWithObject: true });
    return {
      data,
      contentType: 'image/webp',
      width: info.width,
      height: info.height,
    };
  } catch (error) {
    if (error instanceof Error && /pixel limit/i.test(error.message)) {
      throw tooManyPixels();
    }
    // A valid header with broken pixel data.
    throw unsupported();
  }
}
