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
 * Where the photo is on a wide screen: behind the text, light or dark on the
 * left where the text is, or on the right half, passing into the tone.
 */
type BannerPhoto = SectionPhoto & { place?: 'light' | 'dark' | 'right' };

/** The surface, the box of the photo and the veil that keeps the text readable. */
const LOOKS = {
  light: {
    surface: 'bg-[#f1f5f4]',
    box: 'md:absolute md:inset-0 md:m-0',
    veil: 'bg-linear-[180deg,#f1f5f4,transparent_40px] md:bg-linear-[100deg,rgb(248_248_247/0.8),transparent_60%]',
  },
  dark: {
    surface: 'bg-ink text-white',
    box: '',
    veil: 'bg-linear-[180deg,rgb(26_26_25/0.62),transparent_75%] md:bg-linear-[100deg,rgb(26_26_25/0.62),transparent_60%]',
  },
  right: {
    surface: '',
    box: 'md:absolute md:inset-y-0 md:right-0 md:left-[42%] md:m-0',
    // `currentColor` is the tone: the box sets it as its text colour.
    veil: 'bg-linear-[180deg,currentColor,transparent_40px] md:bg-linear-[90deg,currentColor,transparent_38%]',
  },
} as const;

const toneText: Record<Tone, string> = {
  sky: 'text-tone-sky',
  love: 'text-tone-love',
  birthday: 'text-tone-birthday',
};

/**
 * One statement on a coloured surface or with a photo. On a phone a dark photo
 * stays behind the text, any other goes under it.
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
  photo?: BannerPhoto;
}) {
  const place = photo?.place ?? 'light';
  const look = photo && LOOKS[place];
  return (
    <section
      className={`relative isolate flex min-h-[364px] flex-col overflow-hidden rounded-panel px-6 py-7 md:min-h-[378px] md:px-16 md:py-[60px] ${
        !photo || place === 'right' ? 'md:justify-center' : ''
      } ${photo ? '' : 'justify-center'} ${look?.surface || toneClass[tone]}`}
    >
      <div
        className={
          place === 'right' ? 'max-w-[470px] md:w-[42%]' : 'max-w-[470px]'
        }
      >
        <h2
          className={`font-serif text-[30px] leading-[1.12] tracking-[-0.015em] break-words ${
            place === 'right' ? 'lg:text-[40px] xl:text-5xl' : 'md:text-5xl'
          }`}
        >
          {title}
        </h2>
        {text && (
          <p className="mt-3 max-w-[340px] text-base whitespace-pre-line md:mt-4 md:text-[17px]">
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
      {photo && look && (
        <div
          className={`${
            place === 'dark'
              ? 'absolute inset-0 -z-10'
              : 'relative -z-10 -mx-6 mt-5 -mb-7 min-h-52 grow'
          } ${look.box} ${toneText[tone]}`}
        >
          <CoverPhoto photo={photo} />
          <div className={`absolute inset-0 ${look.veil}`} />
        </div>
      )}
    </section>
  );
}
