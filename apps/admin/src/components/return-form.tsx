import { type FormEvent, type ReactNode, useState } from 'react';
import { useTranslations } from 'use-intl';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { Textarea } from '#/components/ui/textarea';
import {
  type OrderLine,
  RETURN_REASONS,
  type ReturnDecision,
  type ReturnReason,
  type Row,
  type SavedItem,
  buildRows,
  decisionsFor,
  findRowsProblem,
  noteRequired,
  toItems,
} from '#/returns/rows';

/** What the form hands over once its own checks pass. An empty note is `null`. */
export interface ReturnFormValues {
  reason: ReturnReason;
  note: string | null;
  items: SavedItem[];
}

interface ReturnFormProps {
  /** The order lines that can come back. */
  lines: readonly OrderLine[];
  /** The return being edited, or nothing for a new one. */
  initial?: { reason: ReturnReason; note: string | null; items: SavedItem[] };
  /** Pieces still open per order line, from a `return_qty_exceeded` answer. */
  returnable?: Record<string, number>;
  /** Lines the API refused to restock (`not_restockable`). */
  refused?: readonly string[];
  submitLabel: string;
  pending: boolean;
  onSubmit: (values: ReturnFormValues) => void;
  /** Extra buttons next to the submit button (Receive, Cancel). */
  actions?: (state: { dirty: boolean }) => ReactNode;
}

/**
 * Reason, note and one row per order line (a quantity and a decision), for
 * "new return" and "edit an authorized return". Rows with quantity 0 are not
 * sent. The API stays the judge of the open quantities and of restocking.
 */
export function ReturnForm({
  lines,
  initial,
  returnable = {},
  refused = [],
  submitLabel,
  pending,
  onSubmit,
  actions,
}: ReturnFormProps) {
  const t = useTranslations('returns.form');
  const reasons = useTranslations('returns.reasons');
  const decisions = useTranslations('returns.decisions');

  const [reason, setReason] = useState<ReturnReason>(
    initial?.reason ?? 'quality',
  );
  const [note, setNote] = useState(initial?.note ?? '');
  const [rows, setRows] = useState<Row[]>(() =>
    buildRows(lines, initial?.items),
  );
  const [problem, setProblem] = useState<
    ReturnType<typeof findRowsProblem> | 'note'
  >(null);

  const snapshot = () =>
    JSON.stringify([
      reason,
      note.trim(),
      rows.map((row) => [row.orderItemId, row.qty.trim(), row.decision]),
    ]);
  const [initialSnapshot] = useState(snapshot);
  const dirty = snapshot() !== initialSnapshot;

  const lineOf = (id: string) => lines.find((line) => line.id === id);

  function change(key: string, patch: Partial<Row>) {
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (noteRequired(reason) && note.trim() === '') {
      setProblem('note');
      return;
    }
    const found = findRowsProblem(lines, rows);
    setProblem(found);
    if (found) return;
    onSubmit({ reason, note: note.trim() || null, items: toItems(rows) });
  }

  const message =
    problem === 'note'
      ? t('problems.noteRequired')
      : problem
        ? t(`problems.${problem.problem}`, {
            product: lineOf(problem.orderItemId ?? '')?.productName ?? '',
          })
        : null;

  return (
    <form onSubmit={submit} className="flex flex-col gap-6" noValidate>
      {message && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="return-reason">{t('reason')}</Label>
          <Select
            value={reason}
            onValueChange={(value) => setReason(value as ReturnReason)}
          >
            <SelectTrigger id="return-reason">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RETURN_REASONS.map((value) => (
                <SelectItem key={value} value={value}>
                  {reasons(value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Label htmlFor="return-note">
            {noteRequired(reason) ? t('noteRequired') : t('note')}
          </Label>
          <Textarea
            id="return-note"
            value={note}
            maxLength={2000}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </div>
      <section aria-labelledby="return-lines" className="flex flex-col gap-3">
        <h2 id="return-lines" className="text-lg font-medium">
          {t('lines')}
        </h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.product')}</TableHead>
              <TableHead className="text-right">{t('columns.sold')}</TableHead>
              <TableHead className="w-32">{t('columns.qty')}</TableHead>
              <TableHead className="w-56">{t('columns.decision')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const line = lineOf(row.orderItemId);
              if (!line) return null;
              const open = returnable[line.id];
              return (
                <TableRow key={row.key}>
                  <TableCell>
                    <div className="font-medium">{line.productName}</div>
                    {line.sku && (
                      <div className="text-muted-foreground text-xs">
                        {line.sku}
                      </div>
                    )}
                    {open !== undefined && (
                      <div role="alert" className="text-destructive text-xs">
                        {t('returnable', { count: open })}
                      </div>
                    )}
                    {refused.includes(line.id) && (
                      <div role="alert" className="text-destructive text-xs">
                        {t('notRestockable')}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right">{line.qty}</TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={line.qty}
                      aria-label={t('qtyOf', { product: line.productName })}
                      value={row.qty}
                      onChange={(event) =>
                        change(row.key, { qty: event.target.value })
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <Select
                      value={row.decision}
                      onValueChange={(value) =>
                        change(row.key, { decision: value as ReturnDecision })
                      }
                    >
                      <SelectTrigger
                        aria-label={t('decisionOf', {
                          product: line.productName,
                        })}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {decisionsFor(line).map((value) => (
                          <SelectItem key={value} value={value}>
                            {decisions(value)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <p className="text-muted-foreground text-sm">{t('decisionsHint')}</p>
      </section>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? t('saving') : submitLabel}
        </Button>
        {actions?.({ dirty })}
      </div>
    </form>
  );
}
