import { ArrowIcon } from '#/components/icons';
import {
  CoverPhoto,
  type LabelledLink,
  SectionHeading,
  SectionLink,
  type SectionPhoto,
  type Tone,
  toneClass,
} from './section-parts';

export interface PhotoCard extends LabelledLink {
  text: string | null;
  photo: SectionPhoto | null;
  tone: Tone;
  /** Language of the texts, when it is not that of the page. */
  lang?: string;
}

/** Large cards with a photo, a name and a line of text: three in a row, on a phone one under another. */
export function PhotoCards({
  title,
  link,
  cards,
}: {
  title?: string;
  link?: LabelledLink;
  cards: PhotoCard[];
}) {
  if (!cards.length) return null;
  return (
    <section>
      {title && <SectionHeading title={title} link={link} />}
      <ul className="grid gap-3 md:grid-cols-3 md:gap-4">
        {cards.map((card, index) => (
          <li key={index} lang={card.lang} className="grid min-w-0">
            <SectionLink
              link={card}
              className="flex min-w-0 overflow-hidden rounded-panel bg-white shadow-md hover:text-ink md:flex-col"
            >
              <span
                className={`relative block min-h-[140px] w-[124px] flex-none md:h-[300px] md:w-full ${toneClass[card.tone]}`}
              >
                {card.photo && <CoverPhoto photo={card.photo} />}
              </span>
              <span className="flex min-w-0 grow flex-col justify-center px-4 py-3.5 md:justify-start md:pt-5 md:pb-[22px] lg:px-6">
                <span className="flex items-center justify-between gap-3 font-serif text-xl leading-[1.2] tracking-[-0.015em] lg:text-2xl">
                  <span className="min-w-0 break-words">{card.label}</span>
                  <ArrowIcon />
                </span>
                {card.text && (
                  <span className="mt-1.5 text-[15px] text-stone md:mt-2 md:text-base">
                    {card.text}
                  </span>
                )}
              </span>
            </SectionLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
