import type { SectionPhoto } from './section-parts';

/** One photo in its own proportions, never larger than it is, with a caption under it. */
export function Photo({
  photo,
  caption,
}: {
  photo: SectionPhoto;
  caption?: string;
}) {
  return (
    <figure>
      <img
        src={photo.url}
        alt={photo.alt ?? ''}
        width={photo.width}
        height={photo.height}
        loading="lazy"
        className="block h-auto max-h-[640px] w-auto max-w-full rounded-panel"
      />
      {caption && (
        <figcaption className="mt-3 max-w-[720px] text-[15px] break-words text-stone">
          {caption}
        </figcaption>
      )}
    </figure>
  );
}
