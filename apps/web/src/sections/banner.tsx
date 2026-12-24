import { buttonClass } from '#/components/button-class';
import {
  CoverPhoto,
  type LabelledLink,
  SectionLink,
  type SectionPhoto,
  type Tone,
  toneClass,
} from './section-parts';

/**
 * One statement on a coloured surface or over a photo. The photo needs a
 * calm left side for the text; `onDark` says that side is dark. On a phone a
 * light photo goes under the text, a dark one stays behind it.
 */
export function Banner({
  title,
  text,
  link,
  tone = 'sky',
  photo,
}: {
  title: string;
  text?: string;
  link?: LabelledLink;
  tone?: Tone;
  photo?: SectionPhoto & { onDark?: boolean };
}) {
  const dark = photo?.onDark === true;
  const surface = photo
    ? dark
      ? 'bg-ink text-white'
      : 'bg-[#f1f5f4]'
    : toneClass[tone];
  return (
    <section
      className={`relative isolate flex min-h-[364px] flex-col overflow-hidden rounded-panel px-6 py-7 md:min-h-[378px] md:px-16 md:py-[60px] ${
        photo ? '' : 'justify-center'
      } ${surface}`}
    >
      <div className="max-w-[470px]">
        <h2 className="font-serif text-[30px] leading-[1.12] tracking-[-0.015em] break-words md:text-5xl">
          {title}
        </h2>
        {text && (
          <p className="mt-3 max-w-[340px] text-base md:mt-4 md:text-[17px]">
            {text}
          </p>
        )}
        {link && (
          <SectionLink
            link={link}
            className={`${buttonClass.plain} mt-5 h-11 md:mt-6`}
          >
            {link.label}
          </SectionLink>
        )}
      </div>
      {photo && (
        <div
          className={
            dark
              ? 'absolute inset-0 -z-10'
              : 'relative -z-10 -mx-6 mt-5 -mb-7 min-h-44 grow md:absolute md:inset-0 md:m-0'
          }
        >
          <CoverPhoto photo={photo} />
          <div
            className={`absolute inset-0 ${
              dark
                ? 'bg-linear-[180deg,rgb(26_26_25/0.62),transparent_75%] md:bg-linear-[100deg,rgb(26_26_25/0.62),transparent_60%]'
                : 'bg-linear-[180deg,#f1f5f4,transparent_40px] md:bg-linear-[100deg,rgb(248_248_247/0.8),transparent_60%]'
            }`}
          />
        </div>
      )}
    </section>
  );
}
