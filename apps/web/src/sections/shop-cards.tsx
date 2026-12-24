import { buttonClass } from '#/components/button-class';
import { PinIcon } from '#/components/icons';
import { type LabelledLink, SectionLink } from './section-parts';

export interface ShopCard {
  id: string;
  name: string;
  /** When it can be visited ("Today until 20:00"); null when no hours are set. */
  when: string | null;
  /** Works today: the pin is coloured. */
  today: boolean;
  /** The button; `ariaLabel` also names the shop. */
  link: LabelledLink & { ariaLabel: string };
}

/** Shops to choose from, next to a heading with a short text. */
export function ShopCards({
  title,
  text,
  link,
  shops,
}: {
  title: string;
  text: string;
  link?: LabelledLink;
  shops: ShopCard[];
}) {
  if (!shops.length) return null;
  return (
    <section className="grid gap-5 lg:grid-cols-[360px_minmax(0,1fr)] lg:items-center lg:gap-14">
      <div>
        <h2 className="section-title">{title}</h2>
        <p className="mt-2.5 max-w-[340px] text-stone md:mt-3.5">{text}</p>
        {link && (
          <p className="mt-2.5 md:mt-3.5">
            <SectionLink link={link} className="text-blue">
              {link.label}
            </SectionLink>
          </p>
        )}
      </div>
      <ul className="grid gap-2.5 md:grid-cols-2 md:gap-3.5">
        {shops.map((shop) => (
          <li
            key={shop.id}
            className="flex min-w-0 items-center gap-3.5 rounded-card bg-white px-4 py-3.5 shadow-md md:px-5 md:py-[18px]"
          >
            <span
              className={`flex size-11 flex-none items-center justify-center rounded-full ${
                shop.today ? 'bg-rose-tint text-rose' : 'bg-mist text-stone'
              }`}
            >
              <PinIcon />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-[17px] leading-[1.3] font-semibold break-words">
                {shop.name}
              </h3>
              {shop.when && (
                <p className="mt-0.5 text-[15px] text-stone">{shop.when}</p>
              )}
            </div>
            <SectionLink
              link={shop.link}
              aria-label={shop.link.ariaLabel}
              className={`${buttonClass.plain} h-11 flex-none`}
            >
              {shop.link.label}
            </SectionLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
