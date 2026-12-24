import { type RefObject, useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';
import { buttonClass } from '#/components/button-class';
import { BuyResult } from './buy-card';
import type { Buy } from './use-buy';

/** Height of the header, which stays at the top of a phone. */
const HEADER_PX = 60;

/** True when the element has gone up under the header. */
function useScrolledAway(target: RefObject<HTMLElement | null>): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    const element = target.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        setAway(
          !entry.isIntersecting && entry.boundingClientRect.top < HEADER_PX,
        );
      },
      { rootMargin: `-${HEADER_PX}px 0px 0px 0px` },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [target]);
  return away;
}

/**
 * The price and the buy button of a phone, above the tab bar, once the button
 * of the card is out of sight. The last child of the page: it lies over the
 * content and stops at its end.
 */
export function BuyBar({
  buy,
  priceText,
  soldOut,
  locale,
  cardButton,
}: {
  buy: Buy;
  priceText: string;
  soldOut: boolean;
  locale: string;
  cardButton: RefObject<HTMLButtonElement | null>;
}) {
  const t = useTranslations('product');
  const away = useScrolledAway(cardButton);
  if (!away || soldOut) return null;
  return (
    <div className="sticky bottom-[calc(64px+env(safe-area-inset-bottom))] z-10 -mx-4 border-t border-line bg-white px-4 py-2.5 shadow-bar md:hidden">
      <div className="mb-2 text-[15px] empty:hidden">
        <BuyResult buy={buy} locale={locale} />
      </div>
      <div className="flex items-center gap-4">
        <p className="flex-none text-xl font-semibold">
          {buy.qty > 1 && (
            <span className="text-base font-normal text-stone">
              {buy.qty} ×{' '}
            </span>
          )}
          {priceText}
        </p>
        <button
          type="button"
          disabled={buy.busy}
          onClick={buy.add}
          className={`${buttonClass.buy} h-[54px] min-w-0 grow`}
        >
          {t('addToCart')}
        </button>
      </div>
    </div>
  );
}
