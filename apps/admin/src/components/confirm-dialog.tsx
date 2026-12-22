import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '#/components/ui/alert-dialog';
import { Button } from '#/components/ui/button';
import { FormError } from '#/components/form-error';
import type { ApiError } from '#/server/failure';

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  /** Red confirm button for irreversible actions. */
  destructive?: boolean;
  pending: boolean;
  /** Failure of the last attempt; the dialog stays open to show it. */
  error?: ApiError | null;
  onConfirm: () => void;
}

/** Asks before an action that is hard to undo (delete, archive). Closing is up to the caller after success. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive = true,
  pending,
  error = null,
  onConfirm,
}: ConfirmDialogProps) {
  const common = useTranslations('common');
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <FormError error={error} />
        <AlertDialogFooter>
          {/* Not "Cancel": next to "Cancel order" it reads as the action itself. */}
          <AlertDialogCancel disabled={pending}>
            {common('back')}
          </AlertDialogCancel>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            disabled={pending}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
