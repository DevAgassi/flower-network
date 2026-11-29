import { type FormEvent, useState } from 'react';
import { useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import type { StockTransfer } from '#/server/stock-transfers.functions';
import { missingLines, missingQty, parseReceived } from '#/stock/transfers';

interface StockTransferReceiveProps {
  transfer: StockTransfer;
  pending: boolean;
  /** Books the receipt; resolves when the call is over (a failure is shown by the caller). */
  onReceive: (
    items: { variantId: string; qtyReceived: number }[],
  ) => Promise<void>;
}

/**
 * Receive form of a shipped transfer: one "received" input per line, prefilled
 * with the sent quantity, a live "missing" column, and a confirm that lists
 * every missing piece before anything is booked.
 */
export function StockTransferReceive({
  transfer,
  pending,
  onReceive,
}: StockTransferReceiveProps) {
  const t = useTranslations('stockTransfers.receive');
  const view = useTranslations('stockTransfers.view');
  const form = useTranslations('stockTransfers.form');
  const [texts, setTexts] = useState<string[]>(() =>
    transfer.items.map((item) => String(item.qtySent)),
  );
  const [confirming, setConfirming] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const received = transfer.items.map((item, index) =>
    parseReceived(texts[index] ?? '', item.qtySent),
  );
  const valid = received.every((qty) => qty !== null);
  const missing = missingLines(
    transfer.items.flatMap((item, index) => {
      const qtyReceived = received[index];
      return qtyReceived === null || qtyReceived === undefined
        ? []
        : [{ ...item, qtyReceived }];
    }),
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (valid) setConfirming(true);
  }

  async function confirm() {
    try {
      await onReceive(
        transfer.items.map((item, index) => ({
          variantId: item.variantId,
          qtyReceived: received[index] ?? item.qtySent,
        })),
      );
    } finally {
      setConfirming(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-medium">{t('title')}</h2>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{form('columns.product')}</TableHead>
            <TableHead>{form('columns.sku')}</TableHead>
            <TableHead className="text-right">{view('columns.sent')}</TableHead>
            <TableHead>{t('received')}</TableHead>
            <TableHead className="text-right">{t('missing')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {transfer.items.map((item, index) => {
            const qty = received[index] ?? null;
            const bad = submitted && qty === null;
            return (
              <TableRow key={item.id}>
                <TableCell className="font-medium">
                  {item.productName}
                </TableCell>
                <TableCell>{item.sku}</TableCell>
                <TableCell className="text-right">{item.qtySent}</TableCell>
                <TableCell className="align-top">
                  <Input
                    inputMode="numeric"
                    className="w-24"
                    value={texts[index] ?? ''}
                    aria-label={`${t('received')}: ${item.sku}`}
                    aria-invalid={bad}
                    onChange={(event) =>
                      setTexts((current) =>
                        current.map((text, i) =>
                          i === index ? event.target.value : text,
                        ),
                      )
                    }
                  />
                  {bad && (
                    <p role="alert" className="text-destructive mt-1 text-xs">
                      {t('problems.received', { max: item.qtySent })}
                    </p>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  {qty === null ? '—' : missingQty(item.qtySent, qty)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {submitted && !valid && (
        <Alert variant="destructive" role="alert" className="max-w-3xl">
          <AlertDescription>{t('fixProblems')}</AlertDescription>
        </Alert>
      )}
      <div>
        <Button type="submit" disabled={pending}>
          {t('submit')}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('confirmTitle', { number: transfer.number })}
        description={
          missing.length === 0 ? (
            t('confirmComplete')
          ) : (
            <>
              <span className="block">{t('confirmMissing')}</span>
              {missing.map((line) => (
                <span key={line.variantId} className="block">
                  {t('missingLine', {
                    name: line.productName,
                    sku: line.sku,
                    count: line.missing,
                  })}
                </span>
              ))}
            </>
          )
        }
        confirmLabel={t('submit')}
        destructive={missing.length > 0}
        pending={pending}
        onConfirm={() => void confirm()}
      />
    </form>
  );
}
