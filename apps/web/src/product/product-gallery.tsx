import { type ReactNode, useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';
import { ExpandIcon, PlayIcon } from '#/components/icons';
import { type GalleryPhoto, PhotoThumbs } from './photo-thumbs';
import { PhotoViewer } from './photo-viewer';
import { wrapIndex } from './product-content';

const PLAY_EVERY_MS = 4000;
const ROUND =
  'flex size-11 items-center justify-center rounded-full bg-white/92 text-ink shadow-md';

/**
 * The big photo with its small ones: two cells of the page's grid. The photos
 * change by themselves only after the visitor asks for it. `children` stand
 * under the small photos.
 */
export function ProductGallery({
  photos,
  name,
  wide,
  children,
}: {
  photos: GalleryPhoto[];
  name: string;
  /** The photo has the place of both columns, so it is shown whole. */
  wide: boolean;
  children?: ReactNode;
}) {
  const t = useTranslations('product.gallery');
  const tProduct = useTranslations('product');
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [open, setOpen] = useState(false);
  const count = photos.length;

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(
      () => setIndex((i) => wrapIndex(i + 1, count)),
      PLAY_EVERY_MS,
    );
    return () => clearInterval(timer);
  }, [playing, count]);

  function choose(next: number) {
    setPlaying(false);
    setIndex(next);
  }

  return (
    <>
      <div
        className={`relative aspect-[10/11] overflow-hidden rounded-panel bg-tone-sky shadow-md md:aspect-[3/4] ${
          wide ? 'xl:col-span-2 xl:aspect-auto xl:h-[600px]' : ''
        }`}
      >
        {count === 0 && (
          <p className="flex h-full items-center justify-center text-stone">
            {tProduct('noPhoto')}
          </p>
        )}
        {photos.map((photo, i) => (
          <img
            key={photo.id}
            src={photo.url}
            alt={i === index ? (photo.alt ?? name) : ''}
            aria-hidden={i !== index}
            width={photo.width}
            height={photo.height}
            loading={i === 0 ? 'eager' : 'lazy'}
            fetchPriority={i === 0 ? 'high' : 'low'}
            className={`absolute inset-0 block size-full object-cover transition-opacity duration-600 motion-reduce:transition-none ${
              wide ? 'xl:object-contain' : ''
            } ${i === index ? '' : 'opacity-0'}`}
          />
        ))}
        {count > 1 && (
          // One button in both states, so the focus stays on it: while the
          // photos change, the whole photo stops them.
          <button
            type="button"
            aria-label={t(playing ? 'stop' : 'play')}
            onClick={() => setPlaying(!playing)}
            className={
              playing
                ? 'absolute inset-0 rounded-panel -outline-offset-2'
                : `absolute bottom-3.5 left-3.5 ${ROUND}`
            }
          >
            {!playing && <PlayIcon />}
          </button>
        )}
        {count > 0 && (
          <button
            type="button"
            aria-label={t('open')}
            onClick={() => {
              setPlaying(false);
              setOpen(true);
            }}
            className={`absolute top-3.5 right-3.5 ${ROUND}`}
          >
            <ExpandIcon />
          </button>
        )}
      </div>
      {(count > 1 || children) && (
        <div
          className={`flex min-w-0 flex-col gap-6 xl:gap-8 ${wide ? 'xl:col-span-2' : ''}`}
        >
          {count > 1 && (
            <PhotoThumbs
              photos={photos}
              name={name}
              index={index}
              onChoose={choose}
              className="grid grid-cols-6 gap-2 xl:grid-cols-3 xl:gap-2.5"
              thumbClassName="rounded-[9px] shadow-sm after:absolute after:inset-0 after:rounded-[inherit] aria-pressed:after:shadow-[inset_0_0_0_3px_var(--color-rose),inset_0_0_0_5px_rgb(255_255_255/0.9)] xl:rounded-xl"
            />
          )}
          {children}
        </div>
      )}
      {open && (
        <PhotoViewer
          photos={photos}
          name={name}
          index={index}
          onChoose={setIndex}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
