import { type FormEvent, useState } from 'react';
import { isRedirect } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { minorToDecimal, currencyFractionDigits } from '@flower/i18n';
import { useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { useCurrency } from '#/documents/currency';
import { parseCashAmount } from '#/pos/shift';
import type { ApiError } from '#/server/failure';
import { openCashShift } from '#/server/pos-shifts.functions';

interface OpenShiftFormProps {
  locationId: string;
  /** Counted cash of the last closed shift (minor units): the starting value. */
  lastCounted: string | null;
  /** Called after the shift is open, and on `shift_already_open` (somebody opened it first). */
  onOpened: () => void;
}

/** Opening cash of a new shift, pre-filled from the last close. */
export function OpenShiftForm({
  locationId,
  lastCounted,
  onOpened,
}: OpenShiftFormProps) {
  const t = useTranslations('shifts.bar');
  const amountMessages = useTranslations('shifts.amount');
  const currency = useCurrency();
  const open = useServerFn(openCashShift);
  const [cash, setCash] = useState(() =>
    lastCounted === null
      ? ''
      : minorToDecimal(BigInt(lastCounted), currencyFractionDigits(currency)),
  );
  const [pending, setPending] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [lost, setLost] = useState(false);

  const parsed = parseCashAmount(cash, currency, true);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!parsed.ok) return setInvalid(true);
    setInvalid(false);
    setPending(true);
    setError(null);
    setLost(false);
    try {
      const result = await open({
        data: { locationId, openingCash: parsed.amount.toString() },
      });
      if (result.ok || result.error === 'shiftAlreadyOpen') onOpened();
      else setError(result.error);
    } catch (caught) {
      if (isRedirect(caught)) throw caught;
      setLost(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="flex max-w-md flex-col gap-2"
    >
      <FormError error={error} />
      {lost && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t('openLost')}</AlertDescription>
        </Alert>
      )}
      <Label htmlFor="shift-opening">{t('openingCash')}</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="shift-opening"
          inputMode="decimal"
          autoComplete="off"
          required
          className="max-w-48"
          value={cash}
          onChange={(event) => setCash(event.target.value)}
        />
        <Button type="submit" disabled={pending}>
          {pending ? t('opening') : t('open')}
        </Button>
      </div>
      <p className="text-muted-foreground text-sm">{t('openingHint')}</p>
      {invalid && !parsed.ok && (
        <p className="text-destructive text-sm">
          {amountMessages(parsed.problem)}
        </p>
      )}
    </form>
  );
}
