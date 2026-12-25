import { type FormEvent, useState } from 'react';
import { useFormatMoney } from '@flower/i18n/react';
import { useTranslations } from 'use-intl';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { useCurrency } from '#/documents/currency';
import { type Discount, MAX_COUPON_INPUT } from '#/pos/discount';
import type { TicketLine, TicketPricing } from '#/pos/ticket';
import type { PosQuote } from '#/server/pos.functions';

/** "Quality issue, 10%": a discount as the cashier gave it. */
function useDiscountText(): (discount: Discount) => string {
  const t = useTranslations('pos.discount');
  const reasons = useTranslations('orders.adjustments.reasons');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  return ({ value, reason }) =>
    t('given', {
      value:
        'percent' in value
          ? `${value.percent}%`
          : formatMoney(value.amount, currency),
      reason: reasons(reason),
    });
}

/** The florist's fee and the discount of a ticket line, with the button that opens the discount. */
export function LinePricing({
  line,
  name,
  disabled,
  onDiscount,
}: {
  line: TicketLine;
  name: string;
  disabled: boolean;
  onDiscount: () => void;
}) {
  const t = useTranslations('pos');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const discountText = useDiscountText();
  return (
    <>
      {line.kind === 'bouquet' && line.fee !== undefined && (
        <div className="text-muted-foreground text-sm">
          {t('bouquet.fee', { fee: formatMoney(line.fee, currency) })}
        </div>
      )}
      {line.discount && (
        <div className="text-sm" data-testid="pos-line-discount">
          {discountText(line.discount)}
        </div>
      )}
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('discount.openLine', { name })}
        disabled={disabled}
        onClick={onDiscount}
      >
        {line.discount ? t('discount.change') : t('discount.open')}
      </Button>
    </>
  );
}

/** The discount and the promo code of the whole ticket, and what they do to its total. */
export function TicketPricingPanel({
  pricing,
  discounted,
  quote,
  locked,
  onDiscount,
  onCoupon,
}: {
  pricing: TicketPricing;
  /** A manual discount is on the ticket or on a line: no promo code then. */
  discounted: boolean;
  /** The totals of this very ticket; null while unknown or at catalog prices. */
  quote: PosQuote | null;
  locked: boolean;
  onDiscount: () => void;
  onCoupon: (code: string | undefined) => void;
}) {
  const t = useTranslations('pos');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const discountText = useDiscountText();
  const [code, setCode] = useState('');
  const { couponCode } = pricing;
  const refused = quote?.coupon?.reason ?? null;

  function apply(event: FormEvent) {
    event.preventDefault();
    const typed = code.trim();
    if (typed === '') return;
    onCoupon(typed);
    setCode('');
  }

  // Goods first, then only what changes them.
  const rows: [string, string][] = quote
    ? [
        [t('totals.goods'), formatMoney(quote.itemTotal, currency)],
        ...(quote.feeTotal === '0'
          ? []
          : [
              [
                t('totals.fee'),
                `+${formatMoney(quote.feeTotal, currency)}`,
              ] as [string, string],
            ]),
        ...(quote.discountTotal === '0'
          ? []
          : [
              [
                t('totals.discount', { percent: quote.discountPercent }),
                `-${formatMoney(quote.discountTotal, currency)}`,
              ] as [string, string],
            ]),
        ...(quote.promoTotal === '0'
          ? []
          : [
              [
                t('totals.promo', { code: quote.coupon?.code ?? '' }),
                `-${formatMoney(quote.promoTotal, currency)}`,
              ] as [string, string],
            ]),
      ]
    : [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          size="sm"
          disabled={locked || couponCode !== undefined}
          onClick={onDiscount}
        >
          {pricing.discount
            ? t('discount.changeTicket')
            : t('discount.openTicket')}
        </Button>
        {pricing.discount && (
          <span className="text-sm" data-testid="pos-ticket-discount">
            {discountText(pricing.discount)}
          </span>
        )}
      </div>
      {couponCode === undefined ? (
        <form onSubmit={apply} className="flex flex-col gap-1">
          <Label htmlFor="pos-coupon">{t('coupon.label')}</Label>
          <div className="flex gap-2">
            <Input
              id="pos-coupon"
              autoComplete="off"
              className="max-w-48"
              maxLength={MAX_COUPON_INPUT}
              disabled={locked || discounted}
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            <Button
              type="submit"
              variant="outline"
              disabled={locked || discounted || code.trim() === ''}
            >
              {t('coupon.apply')}
            </Button>
          </div>
          {discounted && (
            <p className="text-muted-foreground text-sm">
              {t('coupon.notWithDiscount')}
            </p>
          )}
        </form>
      ) : (
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span data-testid="pos-coupon-applied">
              {t('coupon.applied', { code: couponCode })}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={locked}
              onClick={() => onCoupon(undefined)}
            >
              {t('coupon.remove')}
            </Button>
          </div>
          {refused === null ? (
            <p className="text-muted-foreground text-sm">
              {t('coupon.noDiscounts')}
            </p>
          ) : (
            <p className="text-destructive text-sm" role="alert">
              {t(`coupon.reasons.${refused}`)}
            </p>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <dl
          className="grid max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm"
          data-testid="pos-totals"
        >
          {rows.map(([label, amount]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right">{amount}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
