import { type FormEvent, type ReactNode, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useTranslations } from 'use-intl';
import {
  type PickedVariant,
  VariantPicker,
} from '#/components/documents/variant-picker';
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
import type { StockTransfer } from '#/server/stock-transfers.functions';

const MAX_QTY = 1_000_000;

interface LineState {
  variantId: string;
  sku: string;
  productName: string;
  /** Raw text of the field, parsed on submit. */
  qty: string;
}

/** What the form hands over once its own checks pass. An empty note is `null`. */
export interface TransferFormValues {
  fromLocationId: string;
  toLocationId: string;
  note: string | null;
  items: { variantId: string; qty: number }[];
}

interface LocationOption {
  id: string;
  name: string;
  status: string;
}

interface StockTransferFormProps {
  /** The draft being edited, or nothing for a new transfer. */
  transfer?: StockTransfer;
  /** Locations the user may send from (their active ones). */
  senders: LocationOption[];
  /** Every location (archived too): receivers are its active ones, and it names saved locations that are no longer pickable. */
  allLocations: LocationOption[];
  submitLabel: string;
  pending: boolean;
  onSubmit: (values: TransferFormValues) => void;
  /** Extra buttons next to Save (Ship, Cancel); `dirty` is true while there are unsaved changes. */
  actions?: (state: { dirty: boolean }) => ReactNode;
}

function parseQty(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,7}$/.test(value)) return null;
  const qty = Number(value);
  return qty >= 1 && qty <= MAX_QTY ? qty : null;
}

function snapshot(fields: {
  fromLocationId: string;
  toLocationId: string;
  note: string;
  lines: LineState[];
}): string {
  return JSON.stringify([
    fields.fromLocationId,
    fields.toLocationId,
    fields.note.trim(),
    fields.lines.map((line) => [line.variantId, line.qty.trim()]),
  ]);
}

/** The picked options, plus the saved one when it is no longer in the list (archived, or another user's). */
function withSaved(
  options: LocationOption[],
  savedId: string,
  all: LocationOption[],
): LocationOption[] {
  if (!savedId || options.some((location) => location.id === savedId)) {
    return options;
  }
  const saved = all.find((location) => location.id === savedId);
  return [
    ...options,
    saved ?? { id: savedId, name: savedId.slice(0, 8), status: 'archived' },
  ];
}

/**
 * Header and lines of a stock transfer, for "new transfer" and "edit draft".
 * The receiver list never contains the chosen sender. Problems appear after
 * the first Save attempt and then follow the inputs.
 */
export function StockTransferForm({
  transfer,
  senders,
  allLocations,
  submitLabel,
  pending,
  onSubmit,
  actions,
}: StockTransferFormProps) {
  const t = useTranslations('stockTransfers.form');
  const common = useTranslations('common');

  const [fromLocationId, setFromLocationId] = useState(
    transfer?.fromLocationId ?? senders[0]?.id ?? '',
  );
  const [toLocationId, setToLocationId] = useState(
    transfer?.toLocationId ?? '',
  );
  const [note, setNote] = useState(transfer?.note ?? '');
  const [lines, setLines] = useState<LineState[]>(() =>
    (transfer?.items ?? []).map((item) => ({
      variantId: item.variantId,
      sku: item.sku,
      productName: item.productName,
      qty: String(item.qtySent),
    })),
  );
  const [picking, setPicking] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  // The state the form started from; a saved draft remounts the form with new values.
  const [initialSnapshot] = useState(() =>
    snapshot({ fromLocationId, toLocationId, note, lines }),
  );
  const dirty =
    snapshot({ fromLocationId, toLocationId, note, lines }) !== initialSnapshot;

  const fromOptions = withSaved(senders, fromLocationId, allLocations);
  const toOptions = withSaved(
    allLocations.filter(
      (location) =>
        location.status === 'active' && location.id !== fromLocationId,
    ),
    toLocationId,
    allLocations,
  ).filter((location) => location.id !== fromLocationId);

  const qtys = lines.map((line) => parseQty(line.qty));
  const valid =
    fromLocationId !== '' &&
    toLocationId !== '' &&
    toLocationId !== fromLocationId &&
    lines.length > 0 &&
    qtys.every((qty) => qty !== null);

  function addLine(variant: PickedVariant) {
    setLines((current) => [...current, { ...variant, qty: '1' }]);
  }

  function updateQty(index: number, qty: string) {
    setLines((current) =>
      current.map((line, i) => (i === index ? { ...line, qty } : line)),
    );
  }

  function changeFrom(id: string) {
    setFromLocationId(id);
    if (toLocationId === id) setToLocationId('');
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (!valid) return;
    onSubmit({
      fromLocationId,
      toLocationId,
      note: note.trim() || null,
      items: lines.flatMap((line, index) => {
        const qty = qtys[index] ?? null;
        return qty === null ? [] : [{ variantId: line.variantId, qty }];
      }),
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="transfer-from">{t('from')}</Label>
          <Select value={fromLocationId} onValueChange={changeFrom}>
            <SelectTrigger
              id="transfer-from"
              className="w-full"
              aria-invalid={submitted && fromLocationId === ''}
            >
              <SelectValue placeholder={t('chooseLocation')} />
            </SelectTrigger>
            <SelectContent>
              {fromOptions.map((location) => (
                <SelectItem key={location.id} value={location.id}>
                  {location.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {submitted && fromLocationId === '' && (
            <p role="alert" className="text-destructive text-sm">
              {t('problems.from')}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="transfer-to">{t('to')}</Label>
          <Select value={toLocationId} onValueChange={setToLocationId}>
            <SelectTrigger
              id="transfer-to"
              className="w-full"
              aria-invalid={submitted && toLocationId === ''}
            >
              <SelectValue placeholder={t('chooseLocation')} />
            </SelectTrigger>
            <SelectContent>
              {toOptions.map((location) => (
                <SelectItem key={location.id} value={location.id}>
                  {location.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {submitted && toLocationId === '' && (
            <p role="alert" className="text-destructive text-sm">
              {t('problems.to')}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Label htmlFor="transfer-note">{t('note')}</Label>
          <Textarea
            id="transfer-note"
            value={note}
            maxLength={2000}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </div>

      <section aria-labelledby="transfer-lines" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-4">
          <h2 id="transfer-lines" className="text-lg font-medium">
            {t('lines')}
          </h2>
          <Button
            type="button"
            variant="outline"
            onClick={() => setPicking(true)}
          >
            {t('addProduct')}
          </Button>
        </div>
        {lines.length === 0 ? (
          <p
            role={submitted ? 'alert' : undefined}
            className={
              submitted ? 'text-destructive text-sm' : 'text-muted-foreground'
            }
          >
            {submitted ? t('problems.noLines') : t('noLines')}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.product')}</TableHead>
                <TableHead>{t('columns.sku')}</TableHead>
                <TableHead>{t('columns.qty')}</TableHead>
                <TableHead>
                  <span className="sr-only">{common('delete')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line, index) => {
                const qtyBad = submitted && qtys[index] === null;
                return (
                  <TableRow key={line.variantId}>
                    <TableCell className="font-medium">
                      {line.productName}
                    </TableCell>
                    <TableCell>{line.sku}</TableCell>
                    <TableCell className="align-top">
                      <Input
                        inputMode="numeric"
                        className="w-24"
                        value={line.qty}
                        aria-label={`${t('columns.qty')}: ${line.sku}`}
                        aria-invalid={qtyBad}
                        onChange={(event) =>
                          updateQty(index, event.target.value)
                        }
                      />
                      {qtyBad && (
                        <p
                          role="alert"
                          className="text-destructive mt-1 text-xs"
                        >
                          {t('problems.qty', { max: MAX_QTY })}
                        </p>
                      )}
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`${common('delete')}: ${line.sku}`}
                        onClick={() =>
                          setLines((current) =>
                            current.filter((_, i) => i !== index),
                          )
                        }
                      >
                        <Trash2 />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </section>

      {submitted && !valid && (
        <Alert variant="destructive" role="alert" className="max-w-3xl">
          <AlertDescription>{t('fixProblems')}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          disabled={pending || (Boolean(transfer) && !dirty)}
        >
          {submitLabel}
        </Button>
        {actions?.({ dirty })}
      </div>
      <VariantPicker
        open={picking}
        onOpenChange={setPicking}
        excludeVariantIds={lines.map((line) => line.variantId)}
        onPick={addLine}
      />
    </form>
  );
}
