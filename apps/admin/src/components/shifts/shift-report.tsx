import { useFormatMoney } from '@flower/i18n/react';
import { useTranslations } from 'use-intl';
import { useCurrency } from '#/documents/currency';
import { signed } from '#/documents/money';
import { differenceKind, signedAmount } from '#/pos/shift';
import type { CashShift } from '#/server/pos-shifts.functions';

/**
 * The totals of a shift: the X-report while it is open, the Z-report once
 * closed (counted cash and the difference; a shortage is highlighted).
 */
export function ShiftReport({ shift }: { shift: CashShift }) {
  const t = useTranslations('shifts.report');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const money = (amount: bigint | string) => formatMoney(amount, currency);
  const { summary } = shift;
  const kind = differenceKind(summary.difference);
  const step = shift.cashRoundingStep;
  const paymentsRounding = BigInt(summary.cashPaymentsRounding);
  const refundsRounding = BigInt(summary.cashRefundsRounding);
  const showRounding =
    step !== null || paymentsRounding !== 0n || refundsRounding !== 0n;

  return (
    <dl className="grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1">
      <Row label={t('opening')} value={money(shift.openingCash)} />
      <Row
        label={t('cashRoundingStep')}
        value={step === null ? t('roundingOff') : money(BigInt(step))}
      />
      <Row
        label={t('cashPayments')}
        detail={t('payments', { count: summary.cashPayments.count })}
        value={money(summary.cashPayments.amount)}
      />
      <Row
        label={t('cardPayments')}
        detail={t('payments', { count: summary.cardPayments.count })}
        value={money(summary.cardPayments.amount)}
      />
      {showRounding && (
        <Row
          label={t('cashPaymentsRounding')}
          value={signed(paymentsRounding, (amount) => money(amount))}
        />
      )}
      <Row label={t('cashIn')} value={money(summary.cashIn)} />
      <Row label={t('cashOut')} value={money(summary.cashOut)} />
      <Row
        label={t('cashRefunds')}
        detail={t('refunds', { count: summary.cashRefunds.count })}
        value={money(summary.cashRefunds.amount)}
      />
      {showRounding && (
        <Row
          label={t('cashRefundsRounding')}
          value={signed(refundsRounding, (amount) => money(amount))}
        />
      )}
      <Row
        label={t('cardRefunds')}
        detail={t('refunds', { count: summary.cardRefunds.count })}
        value={money(summary.cardRefunds.amount)}
      />
      <Row label={t('expected')} value={money(summary.expectedCash)} strong />
      {shift.countedCash !== null && (
        <Row label={t('counted')} value={money(shift.countedCash)} strong />
      )}
      {kind !== null && summary.difference !== null && (
        <Row
          label={t('difference')}
          detail={t(kind)}
          value={signedAmount(summary.difference, (amount) => money(amount))}
          strong
          alert={kind === 'short'}
        />
      )}
      {shift.closeNote && (
        <>
          <dt className="text-muted-foreground">{t('note')}</dt>
          <dd className="text-right">{shift.closeNote}</dd>
        </>
      )}
    </dl>
  );
}

function Row({
  label,
  detail,
  value,
  strong = false,
  alert = false,
}: {
  label: string;
  detail?: string;
  value: string;
  strong?: boolean;
  alert?: boolean;
}) {
  return (
    <>
      <dt className={alert ? 'text-destructive font-semibold' : undefined}>
        {label}
        {detail && (
          <span className="text-muted-foreground ml-2 text-sm">{detail}</span>
        )}
      </dt>
      <dd
        className={[
          'text-right',
          strong ? 'font-semibold' : '',
          alert ? 'text-destructive' : '',
        ].join(' ')}
      >
        {value}
      </dd>
    </>
  );
}
