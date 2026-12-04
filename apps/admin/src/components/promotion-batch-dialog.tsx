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
import { codesCsv } from '#/promotions/codes';
import type { CouponCode } from '#/server/promotions.functions';

interface BatchDialogProps {
  /** The codes just generated; the dialog is open while there are any. */
  codes: CouponCode[] | null;
  onClose: () => void;
}

/** Result of "generate a batch": all codes with Copy all and Download CSV. */
export function BatchDialog({ codes, onClose }: BatchDialogProps) {
  const t = useTranslations('promotions.codes.batchResult');
  const common = useTranslations('common');
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  async function copyAll() {
    if (!codes) return;
    try {
      await navigator.clipboard.writeText(
        codes.map(({ code }) => code).join('\n'),
      );
      setCopied(true);
      setCopyFailed(false);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  }

  function download() {
    if (!codes) return;
    const url = URL.createObjectURL(
      new Blob([codesCsv(codes)], { type: 'text/csv;charset=utf-8' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'coupon-codes.csv';
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function onOpenChange(open: boolean) {
    if (open) return;
    setCopied(false);
    setCopyFailed(false);
    onClose();
  }

  return (
    <Dialog open={codes !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>
            {t('description', { count: codes?.length ?? 0 })}
          </DialogDescription>
        </DialogHeader>
        <textarea
          readOnly
          aria-label={t('title')}
          rows={10}
          value={codes?.map(({ code }) => code).join('\n') ?? ''}
          className="border-input bg-background rounded-md border p-2 font-mono text-sm"
        />
        {copyFailed && (
          <p className="text-destructive text-sm" role="alert">
            {t('copyFailed')}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => void copyAll()}
          >
            {copied ? common('copied') : t('copyAll')}
          </Button>
          <Button type="button" variant="outline" onClick={download}>
            {t('downloadCsv')}
          </Button>
          <Button type="button" onClick={() => onOpenChange(false)}>
            {common('done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
