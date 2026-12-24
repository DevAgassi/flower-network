import type { ReactNode } from 'react';
import { type LabelledLink, SectionLink } from '#/sections/section-parts';
import type { GalleryPhoto } from './photo-thumbs';
import { ProductGallery } from './product-gallery';

/**
 * The first screen of a product: the photo, the small photos with the
 * occasions, and the card with the purchase. One column on a phone, two on a
 * tablet, three on a computer.
 */
export function ProductStage({
  photos,
  galleryKey,
  name,
  occasions,
  children,
}: {
  photos: GalleryPhoto[];
  /** A new key starts the gallery from its first photo; the card stays as it is. */
  galleryKey: string;
  name: string;
  occasions: { title: string; links: LabelledLink[] };
  children: ReactNode;
}) {
  // No small photos for the middle column: the big one takes its place.
  const wide = photos.length < 2;
  return (
    <div
      className={`grid gap-4 md:grid-cols-[minmax(0,1fr)_340px] md:grid-rows-[auto_1fr] md:items-start lg:grid-cols-[minmax(0,1fr)_420px] xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_420px] ${wide ? '' : 'xl:grid-rows-1'}`}
    >
      <ProductGallery key={galleryKey} photos={photos} name={name} wide={wide}>
        {occasions.links.length > 0 && (
          <Occasions {...occasions} centered={!wide} />
        )}
      </ProductGallery>
      <div
        className={`min-w-0 md:col-start-2 md:row-span-2 md:row-start-1 xl:col-start-3 ${wide ? '' : 'xl:row-span-1'}`}
      >
        {children}
      </div>
    </div>
  );
}

function Occasions({
  title,
  links,
  centered,
}: {
  title: string;
  links: LabelledLink[];
  /** In the middle column of a computer. */
  centered: boolean;
}) {
  return (
    <section>
      <h2
        className={`mb-3 font-serif text-xl leading-[1.18] tracking-[-0.015em] xl:mb-4 xl:text-2xl ${centered ? 'xl:text-center' : ''}`}
      >
        {title}
      </h2>
      <ul
        className={`-mx-4 swipe-row gap-2 px-4 py-1 md:mx-0 md:flex-wrap md:overflow-visible md:p-0 ${centered ? 'xl:justify-center' : ''}`}
      >
        {links.map((link) => (
          <li key={link.path} className="flex-none">
            <SectionLink
              link={link}
              className="flex h-11 items-center rounded-full bg-white px-[18px] text-[15px] shadow-sm"
            >
              {link.label}
            </SectionLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
