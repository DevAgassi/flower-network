import { type FormEvent, useId, useState } from 'react';
import { useTranslations } from 'use-intl';
import { buttonClass } from '#/components/button-class';
import { CheckIcon, SmallCloseIcon } from '#/components/icons';
import type { CartView } from './cart-logic';

/** The promo code of the cart: a field, or the code that is applied. */
export function CartPromo({
  coupon,
  busy,
  onApply,
  onRemove,
}: {
  coupon: CartView['coupon'];
  busy: boolean;
  /** Resolves to the text of a refusal, null when the code is taken. */
  onApply: (code: string) => Promise<string | null>;
  onRemove: () => void;
}) {
  const t = useTranslations('cart.promo');
  const id = useId();
  const [code, setCode] = useState('');
  const [refusal, setRefusal] = useState<string | null>(null);

  if (coupon) {
    const applied = coupon.status === 'applied';
    return (
      <div>
        <div
          className={`flex min-h-12 items-center gap-2 rounded-control pr-1 pl-3.5 ${applied ? 'bg-sky' : 'bg-rose-tint'}`}
        >
          {applied && <CheckIcon className="flex-none text-blue" />}
          <p className="min-w-0 grow py-2 break-words">
            {t('applied', { code: coupon.code })}
          </p>
          <button
            type="button"
            aria-disabled={busy}
            aria-label={t('remove')}
            onClick={onRemove}
            className="flex size-11 flex-none items-center justify-center text-stone"
          >
            <SmallCloseIcon />
          </button>
        </div>
        {applied
          ? coupon.freeShipping && (
              <p className="mt-1.5 text-sm text-stone">{t('freeShipping')}</p>
            )
          : coupon.reason && (
              <p role="alert" className="mt-1.5 text-sm text-berry">
                {t(`reasons.${coupon.reason}`)}
              </p>
            )}
      </div>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !code.trim()) return;
    setRefusal(null);
    const refused = await onApply(code);
    setRefusal(refused);
    if (!refused) setCode('');
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <label htmlFor={id} className="mb-1.5 block text-sm text-stone">
        {t('label')}
      </label>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2.5">
        <input
          id={id}
          type="text"
          value={code}
          maxLength={64}
          autoComplete="off"
          autoCapitalize="characters"
          enterKeyHint="done"
          aria-invalid={refusal ? true : undefined}
          aria-describedby={refusal ? `${id}-error` : undefined}
          onChange={(event) => setCode(event.target.value)}
          className="form-field"
        />
        <button
          type="submit"
          disabled={!code.trim()}
          aria-disabled={busy}
          className={`${buttonClass.soft} h-12`}
        >
          {t('apply')}
        </button>
      </div>
      <p
        id={`${id}-error`}
        role="alert"
        className="mt-1.5 text-sm text-berry empty:hidden"
      >
        {refusal}
      </p>
    </form>
  );
}
