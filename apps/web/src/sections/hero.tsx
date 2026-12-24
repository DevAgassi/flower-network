import { useId, useState } from 'react';
import { buttonClass } from '#/components/button-class';
import {
  CoverPhoto,
  type LabelledLink,
  SectionLink,
  type SectionPhoto,
} from './section-parts';

const MAX_PHOTOS = 3;

/** Grid of the photos by their number: the first is the large one. */
const photoGrid: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-[1.55fr_1fr]',
  3: 'grid-cols-[1.55fr_1fr] grid-rows-2 *:first:row-span-2',
};

/**
 * The first screen of a page: heading, text, up to three photos and one
 * button. With `choice` the visitor picks an option and the button opens it.
 */
export function Hero({
  title,
  text,
  photos,
  choice,
  action,
}: {
  title: string;
  text: string;
  photos: SectionPhoto[];
  choice?: { label: string; options: LabelledLink[] };
  /** The button; its own link is used when there is nothing to choose from. */
  action: LabelledLink;
}) {
  const shown = photos.slice(0, MAX_PHOTOS);
  return (
    <section
      className={`grid gap-5 lg:items-center lg:gap-x-14 lg:gap-y-8 ${
        shown.length ? 'lg:grid-cols-2' : ''
      }`}
    >
      <div className="lg:self-end">
        <h1 className="font-serif text-[34px] leading-[1.08] tracking-[-0.015em] break-words lg:text-[56px]">
          {title}
        </h1>
        <p className="mt-3 max-w-[480px] text-stone lg:mt-[18px] lg:text-lg">
          {text}
        </p>
      </div>
      {shown.length > 0 && (
        <div
          className={`grid h-[300px] gap-2.5 md:h-[440px] lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:h-[560px] lg:gap-4 ${photoGrid[shown.length]}`}
        >
          {shown.map((photo, index) => (
            <div
              key={photo.url}
              className="relative overflow-hidden rounded-panel bg-tone-sky shadow-md"
            >
              <CoverPhoto photo={photo} eager={index === 0} />
            </div>
          ))}
        </div>
      )}
      <div className="lg:self-start">
        {choice?.options.length ? (
          <HeroChoice choice={choice} label={action.label} />
        ) : (
          <SectionLink
            link={action}
            className={`${buttonClass.buy} h-[54px] w-full md:w-auto md:px-10`}
          >
            {action.label}
          </SectionLink>
        )}
      </div>
    </section>
  );
}

function HeroChoice({
  choice,
  label,
}: {
  choice: { label: string; options: LabelledLink[] };
  label: string;
}) {
  const group = useId();
  const [picked, setPicked] = useState(0);
  const link = choice.options[picked] ?? choice.options[0];
  if (!link) return null;
  return (
    <div className="rounded-panel bg-white p-[18px] shadow-md md:p-6">
      <fieldset>
        <legend className="mb-2.5 font-medium">{choice.label}</legend>
        <div className="flex flex-wrap gap-2">
          {choice.options.map((option, index) => (
            <label
              key={option.path}
              className="flex min-h-11 cursor-pointer items-center rounded-full border border-line bg-white px-3.5 py-1.5 text-[15px] has-checked:border-rose has-checked:bg-rose-tint has-checked:font-medium has-checked:inset-ring has-checked:inset-ring-rose has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-blue md:px-4"
            >
              <input
                type="radio"
                name={group}
                checked={option === link}
                onChange={() => setPicked(index)}
                className="sr-only"
              />
              {option.label}
            </label>
          ))}
        </div>
      </fieldset>
      <SectionLink
        link={link}
        className={`${buttonClass.buy} mt-[22px] h-[54px] w-full`}
      >
        {label}
      </SectionLink>
    </div>
  );
}
