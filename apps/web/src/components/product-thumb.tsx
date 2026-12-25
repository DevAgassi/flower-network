import type { SectionPhoto } from '#/sections/section-parts';
import { FlowerIcon } from './icons';

/**
 * The small photo of a line in the cart or an order. Without a text of its
 * own: the name of the product is next to it.
 */
export function ProductThumb({
  image,
  className,
}: {
  image: SectionPhoto | null | undefined;
  /** The size of the box. */
  className: string;
}) {
  return image ? (
    <img
      src={image.url}
      alt=""
      width={image.width}
      height={image.height}
      loading="lazy"
      className={`block flex-none rounded-control bg-sky object-cover ${className}`}
    />
  ) : (
    <span
      className={`flex flex-none items-center justify-center rounded-control bg-sky text-blue ${className}`}
    >
      <FlowerIcon />
    </span>
  );
}
