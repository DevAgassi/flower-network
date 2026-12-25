import { useTranslations } from 'use-intl';
import type { VariantCard } from '#/catalog/catalog.functions';
import { ProductThumb } from './product-thumb';

export interface OrderLine {
  id: string;
  name: string;
  qty: number;
  totalText: string | null;
  /** Options and photo; null when the variant is not for sale any more. */
  card: VariantCard | null;
}

/** What is ordered, without a way to change it: the checkout and the order page. */
export function OrderLines({ lines }: { lines: OrderLine[] }) {
  const t = useTranslations('order');
  return (
    <ul className="flex flex-col gap-3">
      {lines.map(({ id, name, qty, totalText, card }) => (
        <li
          key={id}
          className="grid grid-cols-[56px_minmax(0,1fr)_auto] items-center gap-3"
        >
          <ProductThumb image={card?.image} className="h-[70px] w-14" />
          <div className="min-w-0">
            <p className="leading-[1.35] break-words">{name}</p>
            <p className="text-sm break-words text-stone">
              {[...(card?.options ?? []), t('pieces', { count: qty })].join(
                ' · ',
              )}
            </p>
          </div>
          <p className="font-medium whitespace-nowrap">{totalText}</p>
        </li>
      ))}
    </ul>
  );
}
