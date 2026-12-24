import {
  CoverPhoto,
  type LabelledLink,
  SectionHeading,
  SectionLink,
  type SectionPhoto,
} from './section-parts';

export interface PhotoTile extends LabelledLink {
  photo: SectionPhoto | null;
}

/** Small tiles, a photo and a name each: six in a row, two on a phone. */
export function PhotoTiles({
  title,
  link,
  tiles,
}: {
  title: string;
  link?: LabelledLink;
  tiles: PhotoTile[];
}) {
  if (!tiles.length) return null;
  return (
    <section>
      <SectionHeading title={title} link={link} />
      <ul className="grid grid-cols-2 gap-2.5 md:grid-cols-3 md:gap-3.5 lg:grid-cols-6">
        {tiles.map((tile) => (
          <li key={tile.path} className="grid min-w-0">
            <SectionLink
              link={tile}
              className="flex min-w-0 flex-col overflow-hidden rounded-card bg-white shadow-md"
            >
              <span className="relative block h-[120px] bg-tone-sky md:aspect-square md:h-auto">
                {tile.photo && <CoverPhoto photo={tile.photo} />}
              </span>
              <span className="flex min-h-12 grow items-center px-3.5 py-2.5 leading-tight font-medium break-words">
                {tile.label}
              </span>
            </SectionLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
