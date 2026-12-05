import { type FormEvent, useState } from 'react';
import { isRedirect } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { Textarea } from '#/components/ui/textarea';
import { useCurrency } from '#/documents/currency';
import { MAX_CLOSE_NOTE, optionalText, parseCashAmount } from '#/pos/shift';
import type { ApiError } from '#/server/failure';
import { type CashShift, closeCashShift } from '#/server/pos-shifts.functions';

interface CloseShiftFormProps {
  shiftId: string;
  /** Called with the closed shift (the Z-report). */
  onClosed: (shift: CashShift) => void;
  /** `shift_closed`: somebody closed it first, the screen reloads. */
  onAlreadyClosed: () => void;
  onCancel?: () => void;
}

/** Counted cash and an optional note; the answer is the Z-report. */
export function CloseShiftForm({
  shiftId,
  onClosed,
  onAlreadyClosed,
  onCancel,
}: CloseShiftFormProps) {
  const t = useTranslations('shifts.close');
  const amountMessages = useTranslations('shifts.amount');
  const common = useTranslations('common');
  const currency = useCurrency();
  const close = useServerFn(closeCashShift);
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<'amount' | 'note' | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [lost, setLost] = useState(false);

  const parsed = parseCashAmount(counted, currency, true);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const text = optionalText(note, MAX_CLOSE_NOTE);
    if (!parsed.ok) return setProblem('amount');
    if (text === false) return setProblem('note');
    setProblem(null);
    setPending(true);
    setError(null);
    setLost(false);
    try {
      const result = await close({
        data: {
          shiftId,
          countedCash: parsed.amount.toString(),
          ...(text === undefined ? {} : { note: text }),
        },
      });
      if (result.ok) {
        onClosed(result.shift);
      } else if (result.error === 'shiftClosed') {
        onAlreadyClosed();
      } else {
        setError(result.error);
      }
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
      className="flex max-w-md flex-col gap-3"
    >
      <h3 className="text-lg font-medium">{t('title')}</h3>
      <FormError error={error} />
      {lost && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t('failed')}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="close-counted">{t('counted')}</Label>
        <Input
          id="close-counted"
          inputMode="decimal"
          autoComplete="off"
          required
          className="max-w-48"
          value={counted}
          onChange={(event) => setCounted(event.target.value)}
        />
        <p className="text-muted-foreground text-sm">{t('countedHint')}</p>
        {problem === 'amount' && !parsed.ok && (
          <p className="text-destructive text-sm">
            {amountMessages(parsed.problem)}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="close-note">{t('note')}</Label>
        <Textarea
          id="close-note"
          rows={2}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <p className="text-muted-foreground text-sm">{t('noteHint')}</p>
        {problem === 'note' && (
          <p className="text-destructive text-sm">{t('noteTooLong')}</p>
        )}
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? t('submitting') : t('submit')}
        </Button>
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            {common('cancel')}
          </Button>
        )}
      </div>
    </form>
  );
}
