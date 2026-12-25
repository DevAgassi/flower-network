import type { ReactNode } from 'react';
import type { StateTone } from '#/checkout/order-steps';

const TONES: Record<StateTone, string> = {
  wait: 'bg-tone-birthday text-ink',
  way: 'bg-sky-deep text-ink',
  done: 'bg-mist text-stone',
};

/** The state of an order or of its payment. */
export function StateBadge({
  tone,
  children,
}: {
  tone: StateTone;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-block rounded-lg px-2.5 py-1 text-sm leading-[1.4] whitespace-nowrap ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}
