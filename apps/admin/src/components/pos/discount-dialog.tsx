import { type FormEvent, useState } from 'react';
import { useTranslations } from 'use-intl';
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
import { Textarea } from '#/components/ui/textarea';
import { useCurrency } from '#/documents/currency';
import {
  DISCOUNT_REASONS,
  type Discount,
  type DiscountFields,
  type DiscountParse,
  MAX_DISCOUNT_NOTE,
  discountFieldsOf,
  parseDiscount,
} from '#/pos/discount';

/** Gives, changes or removes a discount on a line or on the whole ticket (POS-06). */
export function DiscountDialog({
  target,
  initial,
  onSave,
  onClose,
}: {
  /** Name of the line; null for the whole ticket. */
  target: string | null;
  initial: Discount | undefined;
  /** `undefined` removes the discount. */
  onSave: (discount: Discount | undefined) => void;
  onClose: () => void;
}) {
  const t = useTranslations('pos.discount');
  const reasons = useTranslations('orders.adjustments.reasons');
  const common = useTranslations('common');
  const currency = useCurrency();
  const [fields, setFields] = useState<DiscountFields>(() =>
    discountFieldsOf(initial, currency),
  );
  const [problem, setProblem] = useState<
    Extract<DiscountParse, { ok: false }>['problem'] | null
  >(null);

  function set(change: Partial<DiscountFields>) {
    setProblem(null);
    setFields((current) => ({ ...current, ...change }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = parseDiscount(fields, currency);
    if (parsed.ok) onSave(parsed.discount);
    else setProblem(parsed.problem);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false}>
        <form
          noValidate
          onSubmit={submit}
          className="flex flex-col gap-4"
          data-testid="pos-discount-form"
        >
          <DialogHeader>
            <DialogTitle>
              {target === null
                ? t('ticketTitle')
                : t('lineTitle', { name: target })}
            </DialogTitle>
            <DialogDescription>{t('description')}</DialogDescription>
          </DialogHeader>
          <fieldset className="flex flex-wrap items-center gap-4">
            <legend className="mb-1 text-sm font-medium">{t('kind')}</legend>
            {(['percent', 'amount'] as const).map((kind) => (
              <label key={kind} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="pos-discount-kind"
                  checked={fields.kind === kind}
                  onChange={() => set({ kind, value: '' })}
                />
                {t(`kinds.${kind}`)}
              </label>
            ))}
          </fieldset>
          <div className="flex flex-col gap-1">
            <Label htmlFor="pos-discount-value">{t('value')}</Label>
            <Input
              id="pos-discount-value"
              autoFocus
              inputMode={fields.kind === 'percent' ? 'numeric' : 'decimal'}
              autoComplete="off"
              className="max-w-48"
              aria-invalid={problem === 'percent' || problem === 'amount'}
              value={fields.value}
              onChange={(event) => set({ value: event.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="pos-discount-reason">{t('reason')}</Label>
            <select
              id="pos-discount-reason"
              className="border-input bg-background h-9 rounded-md border px-3"
              aria-invalid={problem === 'reason'}
              value={fields.reason}
              onChange={(event) =>
                set({ reason: event.target.value as DiscountFields['reason'] })
              }
            >
              <option value="">{t('chooseReason')}</option>
              {DISCOUNT_REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {reasons(reason)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="pos-discount-note">
              {fields.reason === 'other' ? t('noteRequired') : t('note')}
            </Label>
            <Textarea
              id="pos-discount-note"
              maxLength={MAX_DISCOUNT_NOTE}
              aria-invalid={problem === 'note'}
              value={fields.note}
              onChange={(event) => set({ note: event.target.value })}
            />
          </div>
          {problem && (
            <p className="text-destructive text-sm" role="alert">
              {t(`problems.${problem}`)}
            </p>
          )}
          <DialogFooter>
            {initial && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => onSave(undefined)}
              >
                {t('remove')}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose}>
              {common('back')}
            </Button>
            <Button type="submit">{t('save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
