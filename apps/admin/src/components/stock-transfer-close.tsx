import { useState } from 'react';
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
import { Label } from '#/components/ui/label';
import { Textarea } from '#/components/ui/textarea';

interface StockTransferCloseProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  number: string;
  pending: boolean;
  /** The trimmed note, or undefined when none was typed. */
  onConfirm: (note: string | undefined) => void;
}

/** Dialog to close a received transfer after review, with an optional note. */
export function StockTransferClose({
  open,
  onOpenChange,
  number,
  pending,
  onConfirm,
}: StockTransferCloseProps) {
  const t = useTranslations('stockTransfers.close');
  const common = useTranslations('common');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('title', { number })}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so the note starts empty each time. */}
        <CloseBody
          pending={pending}
          onCancel={() => onOpenChange(false)}
          onConfirm={onConfirm}
          cancelLabel={common('cancel')}
          label={t('note')}
          submitLabel={t('submit')}
        />
      </DialogContent>
    </Dialog>
  );
}

function CloseBody({
  pending,
  onCancel,
  onConfirm,
  cancelLabel,
  label,
  submitLabel,
}: {
  pending: boolean;
  onCancel: () => void;
  onConfirm: (note: string | undefined) => void;
  cancelLabel: string;
  label: string;
  submitLabel: string;
}) {
  const [note, setNote] = useState('');
  return (
    <>
      <div className="flex flex-col gap-2">
        <Label htmlFor="transfer-close-note">{label}</Label>
        <Textarea
          id="transfer-close-note"
          value={note}
          maxLength={2000}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      <DialogFooter>
        <Button variant="outline" disabled={pending} onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button
          disabled={pending}
          onClick={() => onConfirm(note.trim() || undefined)}
        >
          {submitLabel}
        </Button>
      </DialogFooter>
    </>
  );
}
