import { type FormEvent, useRef, useState } from 'react';
import { isRedirect } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useFormatMoney } from '@flower/i18n/react';
import { useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { useCurrency } from '#/documents/currency';
import { MAX_CASH_REASON, parseCashAmount, trimmedText } from '#/pos/shift';
import type { ApiError } from '#/server/failure';
import { addCashOperation } from '#/server/pos-shifts.functions';

type Kind = 'cash_in' | 'cash_out';

interface CashOperationDialogProps {
  /** The kind being entered; null keeps the dialog closed. */
  kind: Kind | null;
  shiftId: string;
  onClose: () => void;
  /** Called after the operation is saved, before the dialog closes. */
  onSaved: () => void;
  /** The shift changed under us (closed): the screen reloads it. */
  onShiftChanged: () => void;
}

/** Cash in / cash out of the open shift: amount and reason, one idempotency key per opened dialog. */
export function CashOperationDialog({
  kind,
  shiftId,
  onClose,
  onSaved,
  onShiftChanged,
}: CashOperationDialogProps) {
  return (
    <Dialog open={kind !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        {/* Mounted only while open: every opening starts empty with a fresh key. */}
        {kind && (
          <OperationForm
            kind={kind}
            shiftId={shiftId}
            onClose={onClose}
            onSaved={onSaved}
            onShiftChanged={onShiftChanged}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function OperationForm({
  kind,
  shiftId,
  onClose,
  onSaved,
  onShiftChanged,
}: Omit<CashOperationDialogProps, 'kind'> & { kind: Kind }) {
  const t = useTranslations('shifts.operation');
  const amountMessages = useTranslations('shifts.amount');
  const common = useTranslations('common');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const add = useServerFn(addCashOperation);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  // One key per opened dialog: it survives retries (a lost answer, a double
  // click), so the API never writes the operation twice.
  const key = useRef(crypto.randomUUID());
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<'amount' | 'reason' | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [expectedCash, setExpectedCash] = useState<string | null>(null);
  const [lost, setLost] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const parsed = parseCashAmount(amount, currency, false);
    const text = trimmedText(reason, MAX_CASH_REASON);
    if (!parsed.ok) return setProblem('amount');
    if (text === null) return setProblem('reason');
    setProblem(null);
    inFlight.current = true;
    setPending(true);
    setError(null);
    setExpectedCash(null);
    setLost(false);
    try {
      const result = await add({
        data: {
          shiftId,
          idempotencyKey: key.current,
          kind,
          amount: parsed.amount.toString(),
          reason: text,
        },
      });
      if (result.ok) {
        onSaved();
        onClose();
      } else {
        setError(result.error);
        if (result.expectedCash) setExpectedCash(result.expectedCash);
        if (result.error === 'shiftClosed') onShiftChanged();
        // A definite refusal: the next attempt is a different request.
        if (result.error !== 'invalid') key.current = crypto.randomUUID();
      }
    } catch (caught) {
      if (isRedirect(caught)) throw caught;
      // The answer was lost: the key stays, so a retry cannot write twice.
      setLost(true);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  const amountParse = parseCashAmount(amount, currency, false);

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>
          {kind === 'cash_in' ? t('cashInTitle') : t('cashOutTitle')}
        </DialogTitle>
        <DialogDescription>{t('description')}</DialogDescription>
      </DialogHeader>
      {error === 'insufficientCash' && expectedCash !== null ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            {t('insufficient', {
              amount: formatMoney(BigInt(expectedCash), currency),
            })}
          </AlertDescription>
        </Alert>
      ) : (
        <FormError error={error} />
      )}
      {lost && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t('failed')}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="cash-amount">{t('amount')}</Label>
        <Input
          id="cash-amount"
          inputMode="decimal"
          autoComplete="off"
          autoFocus
          required
          className="max-w-48"
          value={amount}
          disabled={lost}
          onChange={(event) => setAmount(event.target.value)}
        />
        {problem === 'amount' && !amountParse.ok && (
          <p className="text-destructive text-sm">
            {amountMessages(amountParse.problem)}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="cash-reason">{t('reason')}</Label>
        <Input
          id="cash-reason"
          autoComplete="off"
          required
          maxLength={MAX_CASH_REASON}
          value={reason}
          disabled={lost}
          onChange={(event) => setReason(event.target.value)}
        />
        <p className="text-muted-foreground text-sm">{t('reasonHint')}</p>
        {problem === 'reason' && (
          <p className="text-destructive text-sm">{t('reasonRequired')}</p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {common('cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? t('submitting') : t('submit')}
        </Button>
      </DialogFooter>
    </form>
  );
}
