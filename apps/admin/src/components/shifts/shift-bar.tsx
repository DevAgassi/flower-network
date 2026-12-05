import { useState } from 'react';
import { useFormatMoney } from '@flower/i18n/react';
import { useFormatter, useNow, useTimeZone, useTranslations } from 'use-intl';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { useCurrency } from '#/documents/currency';
import { openedOnEarlierDay } from '#/pos/shift';
import type { CashShift, CurrentShift } from '#/server/pos-shifts.functions';
import { CashOperationDialog } from './cash-operation-dialog';
import { CloseShiftForm } from './close-shift-form';
import { OpenShiftForm } from './open-shift-form';
import { ShiftReport } from './shift-report';

interface ShiftBarProps {
  storeId: string;
  current: CurrentShift;
  /** Reload the shift (after open, cash in/out, close, or a conflict). */
  onChanged: () => void;
  /** The shift was closed here: the counter hides at once, before the reload. */
  onClosed: (shift: CashShift) => void;
  /** A sale was refused because the shift was not open. */
  saleRefused: boolean;
}

/**
 * The shift bar of /pos: the open shift (who, expected cash, X-report, cash
 * in / out, close) or the form that opens one; after closing, the Z-report.
 */
export function ShiftBar({
  storeId,
  current,
  onChanged,
  onClosed,
  saleRefused,
}: ShiftBarProps) {
  const t = useTranslations('shifts.bar');
  const [closed, setClosed] = useState<CashShift | null>(null);

  if (closed) {
    return (
      <section
        aria-labelledby="shift-z"
        className="flex flex-col gap-3 rounded-lg border p-4"
      >
        <h2 id="shift-z" className="text-lg font-semibold">
          {t('closedTitle')}
        </h2>
        <ShiftReport shift={closed} />
        <Button
          autoFocus
          className="self-start"
          onClick={() => setClosed(null)}
        >
          {t('openNew')}
        </Button>
      </section>
    );
  }

  if (!current.current) {
    return (
      <section
        aria-labelledby="shift-open"
        className="flex flex-col gap-3 rounded-lg border p-4"
      >
        <h2 id="shift-open" className="text-lg font-semibold">
          {t('title')}
        </h2>
        {saleRefused && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{t('saleRefused')}</AlertDescription>
          </Alert>
        )}
        <p>{t('noShift')}</p>
        <OpenShiftForm
          locationId={storeId}
          lastCounted={current.lastClosed?.countedCash ?? null}
          onOpened={onChanged}
        />
      </section>
    );
  }

  return (
    <OpenShift
      shift={current.current}
      onChanged={onChanged}
      onClosed={(shift) => {
        setClosed(shift);
        onClosed(shift);
      }}
    />
  );
}

function OpenShift({
  shift,
  onChanged,
  onClosed,
}: {
  shift: CashShift;
  onChanged: () => void;
  onClosed: (shift: CashShift) => void;
}) {
  const t = useTranslations('shifts.bar');
  const report = useTranslations('shifts.report');
  const format = useFormatter();
  const timeZone = useTimeZone();
  const now = useNow();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const [operation, setOperation] = useState<'cash_in' | 'cash_out' | null>(
    null,
  );
  const [showReport, setShowReport] = useState(false);
  const [closing, setClosing] = useState(false);

  const earlier = timeZone
    ? openedOnEarlierDay(shift.openedAt, now, timeZone)
    : false;
  const opened = new Date(shift.openedAt);
  const when = earlier
    ? format.dateTime(opened, { dateStyle: 'medium', timeStyle: 'short' })
    : format.dateTime(opened, { timeStyle: 'short' });

  return (
    <section
      aria-labelledby="shift-bar"
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="shift-bar" className="text-lg font-semibold">
            {t('title')}
          </h2>
          <p className="text-muted-foreground text-sm">
            {t('openedAt', { when, name: shift.openedBy.name })}
          </p>
        </div>
        <p className="text-lg font-semibold" data-testid="shift-expected">
          {t('expected', {
            amount: formatMoney(shift.summary.expectedCash, currency),
          })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setOperation('cash_in')}>
            {t('cashIn')}
          </Button>
          <Button variant="outline" onClick={() => setOperation('cash_out')}>
            {t('cashOut')}
          </Button>
          <Button
            variant="outline"
            aria-expanded={showReport}
            onClick={() => setShowReport((value) => !value)}
          >
            {showReport ? t('hideReport') : t('showReport')}
          </Button>
          <Button onClick={() => setClosing((value) => !value)}>
            {t('close')}
          </Button>
        </div>
      </div>
      {earlier && (
        <Alert role="alert">
          <AlertDescription>{t('earlierDay')}</AlertDescription>
        </Alert>
      )}
      {showReport && (
        <div className="flex flex-col gap-2">
          <h3 className="font-medium">{report('xTitle')}</h3>
          <ShiftReport shift={shift} />
        </div>
      )}
      {closing && (
        <CloseShiftForm
          shiftId={shift.id}
          onClosed={onClosed}
          onAlreadyClosed={onChanged}
          onCancel={() => setClosing(false)}
        />
      )}
      <CashOperationDialog
        kind={operation}
        shiftId={shift.id}
        onClose={() => setOperation(null)}
        onSaved={onChanged}
        onShiftChanged={onChanged}
      />
    </section>
  );
}
