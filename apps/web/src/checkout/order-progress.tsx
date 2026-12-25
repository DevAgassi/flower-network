import { useTranslations } from 'use-intl';
import { CheckIcon } from '#/components/icons';
import type { GuestOrderView } from './checkout.functions';

const DOTS = {
  done: 'bg-blue text-white',
  now: 'border-[7px] border-blue bg-white',
  next: 'border-[1.5px] border-field bg-white',
};
const NAMES = { done: '', now: 'font-semibold', next: 'text-stone' };

/** The way of an order step by step: along the card, down it on a phone. */
export function OrderProgress({ steps }: { steps: GuestOrderView['steps'] }) {
  const t = useTranslations('order');
  return (
    <ol className="md:grid md:auto-cols-fr md:grid-flow-col">
      {steps.map(({ state, phase, timeText }, i) => {
        const last = i === steps.length - 1;
        return (
          <li
            key={i}
            aria-current={phase === 'now' ? 'step' : undefined}
            className="flex min-w-0 gap-3.5 md:block"
          >
            <span
              aria-hidden="true"
              className="flex flex-none flex-col items-center md:flex-row"
            >
              <span
                className={`flex size-6 flex-none items-center justify-center rounded-full ${DOTS[phase]}`}
              >
                {phase === 'done' && <CheckIcon className="size-4" />}
              </span>
              {!last && (
                <span
                  className={`min-h-[18px] w-0.5 grow md:h-0.5 md:min-h-0 md:w-auto ${phase === 'done' ? 'bg-blue' : 'bg-line'}`}
                />
              )}
            </span>
            <span
              className={`min-w-0 md:block md:pt-2.5 md:pr-3 md:pb-0 ${last ? '' : 'pb-3.5'}`}
            >
              <span className={`block break-words ${NAMES[phase]}`}>
                {t(`states.${state}`)}
              </span>
              {timeText && (
                <span className="block text-sm text-stone">{timeText}</span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
