import { type FormEvent, useState } from 'react';
import { isRedirect } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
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
import type { Approval } from '#/pos/discount';
import type { ApiError } from '#/server/failure';
import { approvePosDiscount } from '#/server/pos.functions';

/**
 * A manager approves a discount above the limit on the cashier's screen with
 * their own email and password (POS-06). The password stays in this dialog and
 * is forgotten with it.
 */
export function ApprovalDialog({
  storeId,
  percent,
  limitPercent,
  onApproved,
  onClose,
}: {
  storeId: string;
  /** The share of the ticket to approve: `discountPercent` of the quote. */
  percent: number;
  limitPercent: number;
  onApproved: (approval: Approval) => void;
  onClose: () => void;
}) {
  const t = useTranslations('pos.approval');
  const errors = useTranslations('errors');
  const common = useTranslations('common');
  const approve = useServerFn(approvePosDiscount);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | 'failed' | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const result = await approve({
        data: { locationId: storeId, email: email.trim(), password, percent },
      });
      if (result.ok) {
        onApproved(result.approval);
        return;
      }
      setError(result.error);
      setPassword('');
    } catch (caught) {
      if (isRedirect(caught)) throw caught;
      setError('failed');
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent showCloseButton={false}>
        <form
          onSubmit={(event) => void submit(event)}
          autoComplete="off"
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>{t('title', { percent })}</DialogTitle>
            <DialogDescription>
              {t('description', { limit: limitPercent })}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1">
            <Label htmlFor="pos-approval-email">{t('email')}</Label>
            <Input
              id="pos-approval-email"
              type="email"
              required
              autoFocus
              autoComplete="off"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="pos-approval-password">{t('password')}</Label>
            <Input
              id="pos-approval-password"
              type="password"
              required
              // Not "current-password": the browser of the cashier must not offer or keep it.
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          {error && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>
                {error === 'failed' ? t('failed') : errors(error)}
              </AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              {common('back')}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t('submitting') : t('submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
