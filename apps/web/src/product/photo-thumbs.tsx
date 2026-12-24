import { useTranslations } from 'use-intl';
import type { SectionPhoto } from '#/sections/section-parts';

export interface GalleryPhoto extends SectionPhoto {
  id: string;
}

/** Small photos that choose the big one; the list and the buttons are styled by the place. */
export function PhotoThumbs({
  photos,
  name,
  index,
  onChoose,
  className,
  thumbClassName,
}: {
  photos: GalleryPhoto[];
  /** Name of the product, for a photo without a text of its own. */
  name: string;
  index: number;
  onChoose: (index: number) => void;
  className: string;
  thumbClassName: string;
}) {
  const t = useTranslations('product.gallery');
  return (
    <ul className={className}>
      {photos.map((photo, i) => (
        <li key={photo.id}>
          <button
            type="button"
            aria-pressed={i === index}
            aria-label={t('photo', {
              number: i + 1,
              total: photos.length,
              alt: photo.alt ?? name,
            })}
            onClick={() => onChoose(i)}
            className={`relative block aspect-[3/4] w-full overflow-hidden ${thumbClassName}`}
          >
            <img
              src={photo.url}
              alt=""
              width={photo.width}
              height={photo.height}
              loading="lazy"
              className="block size-full object-cover"
            />
          </button>
        </li>
      ))}
    </ul>
  );
}
