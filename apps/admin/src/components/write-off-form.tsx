import { type FormEvent, type ReactNode, useState } from 'react';
import { useFormatMoney } from '@flower/i18n/react';
import { Trash2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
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
import { useCurrency } from '#/documents/currency';
import { useOpenBatches } from '#/documents/open-batches';
import type { WriteOff } from '#/server/write-offs.functions';
import {
  MAX_WRITE_OFF_LINES,
  MAX_WRITE_OFF_QTY,
  WRITE_OFF_REASONS,
  type WriteOffReason,
  duplicateLines,
  noteRequired,
  parseWriteOffQty,
} from '#/stock/write-offs';

/** Select values cannot be empty: this stands for "oldest first". */
const FIFO = '__fifo__';

let lineKeys = 0;

interface LineState {
  /** Local row key: the same product may be on several rows. */
  key: number;
  variantId: string;
  sku: string;
  productName: string;
  /** Raw text of the field, parsed on submit. */
  qty: string;
  reason: WriteOffReason;
  /** The chosen batch, '' for oldest first. */
  batchId: string;
}

/** What the form hands over once its own checks pass. An empty note is `null`; no batch means oldest first. */
export interface WriteOffFormValues {
  locationId: string;
  note: string | null;
  items: {
    variantId: string;
    qty: number;
    reason: WriteOffReason;
    batchId?: string;
  }[];
}

interface LocationOption {
  id: string;
  name: string;
}

interface WriteOffFormProps {
  /** The draft being edited, or nothing for a new write-off. */
  writeOff?: WriteOff;
  /** Locations to choose from (the user's active ones). */
  locations: LocationOption[];
  /** Every location (archived too), to name a saved location the user can no longer pick. */
  allLocations?: LocationOption[];
  /** The user holds `inventory:costs`: batches show their unit cost. */
  showCosts: boolean;
  submitLabel: string;
  pending: boolean;
  onSubmit: (values: WriteOffFormValues) => void;
  /** Extra buttons next to Save (Post, Cancel); `dirty` is true while there are unsaved changes. */
  actions?: (state: { dirty: boolean }) => ReactNode;
}

function snapshot(fields: {
  locationId: string;
  note: string;
  lines: LineState[];
}): string {
  return JSON.stringify([
    fields.locationId,
    fields.note.trim(),
    fields.lines.map((line) => [
      line.variantId,
      line.qty.trim(),
      line.reason,
      line.batchId,
    ]),
  ]);
}

/**
 * Header and lines of a write-off, for "new write-off" and "edit draft". The
 * same product may be on several lines (different reasons or batches); each
 * line takes from the oldest batch unless one of the open batches of the
 * location is chosen. Stock is checked only when posting.
 */
export function WriteOffForm({
  writeOff,
  locations,
  allLocations = [],
  showCosts,
  submitLabel,
  pending,
  onSubmit,
  actions,
}: WriteOffFormProps) {
  const t = useTranslations('writeOffs.form');
  const reasons = useTranslations('writeOffs.reasons');
  const common = useTranslations('common');

  const [locationId, setLocationId] = useState(
    writeOff?.locationId ?? locations[0]?.id ?? '',
  );
  const [note, setNote] = useState(writeOff?.note ?? '');
  const [lines, setLines] = useState<LineState[]>(() =>
    (writeOff?.items ?? []).map((item) => ({
      key: ++lineKeys,
      variantId: item.variantId,
      sku: item.sku,
      productName: item.productName,
      qty: String(item.qty),
      reason: item.reason,
      batchId: item.batchId ?? '',
    })),
  );
  const [picking, setPicking] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  // The state the form started from; a saved draft remounts the form with new values.
  const [initialSnapshot] = useState(() =>
    snapshot({ locationId, note, lines }),
  );
  const dirty = snapshot({ locationId, note, lines }) !== initialSnapshot;

  // The saved location may no longer be in the user's list (archived): keep showing it.
  const locationOptions =
    locationId && !locations.some((location) => location.id === locationId)
      ? [
          ...locations,
          {
            id: locationId,
            name:
              allLocations.find((location) => location.id === locationId)
                ?.name ?? locationId.slice(0, 8),
          },
        ]
      : locations;

  const qtys = lines.map((line) => parseWriteOffQty(line.qty));
  const duplicates = new Set(
    duplicateLines(
      lines.map((line) => ({
        variantId: line.variantId,
        batchId: line.batchId || null,
        reason: line.reason,
      })),
    ),
  );
  const noteMissing =
    noteRequired(lines.map((line) => line.reason)) && note.trim() === '';
  const valid =
    locationId !== '' &&
    lines.length > 0 &&
    qtys.every((qty) => qty !== null) &&
    duplicates.size === 0 &&
    !noteMissing;

  function addLine(variant: PickedVariant) {
    setLines((current) => [
      ...current,
      { ...variant, key: ++lineKeys, qty: '', reason: 'wilted', batchId: '' },
    ]);
  }

  function updateLine(key: number, change: Partial<LineState>) {
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...change } : line)),
    );
  }

  /** A batch belongs to one location: changing it clears every chosen batch. */
  function changeLocation(next: string) {
    setLocationId(next);
    setLines((current) => current.map((line) => ({ ...line, batchId: '' })));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (!valid) return;
    onSubmit({
      locationId,
      note: note.trim() || null,
      items: lines.flatMap((line, index) => {
        const qty = qtys[index] ?? null;
        if (qty === null) return [];
        return [
          {
            variantId: line.variantId,
            qty,
            reason: line.reason,
            ...(line.batchId ? { batchId: line.batchId } : {}),
          },
        ];
      }),
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="write-off-location">{t('location')}</Label>
          <Select value={locationId} onValueChange={changeLocation}>
            <SelectTrigger
              id="write-off-location"
              className="w-full"
              aria-invalid={submitted && locationId === ''}
            >
              <SelectValue placeholder={t('chooseLocation')} />
            </SelectTrigger>
            <SelectContent>
              {locationOptions.map((location) => (
                <SelectItem key={location.id} value={location.id}>
                  {location.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {submitted && locationId === '' && (
            <p role="alert" className="text-destructive text-sm">
              {t('problems.location')}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Label htmlFor="write-off-note">{t('note')}</Label>
          <Textarea
            id="write-off-note"
            value={note}
            maxLength={2000}
            aria-invalid={submitted && noteMissing}
            onChange={(event) => setNote(event.target.value)}
          />
          {submitted && noteMissing ? (
            <p role="alert" className="text-destructive text-sm">
              {t('problems.noteRequired')}
            </p>
          ) : (
            lines.some((line) => line.reason === 'other') && (
              <p className="text-muted-foreground text-sm">
                {t('noteRequiredHint')}
              </p>
            )
          )}
        </div>
      </div>

      <section
        aria-labelledby="write-off-lines"
        className="flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id="write-off-lines" className="text-lg font-medium">
            {t('lines')}
          </h2>
          <Button
            type="button"
            variant="outline"
            disabled={lines.length >= MAX_WRITE_OFF_LINES}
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
                <TableHead>{t('columns.reason')}</TableHead>
                <TableHead>{t('columns.batch')}</TableHead>
                <TableHead>
                  <span className="sr-only">{common('delete')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line, index) => {
                const bad = submitted && qtys[index] === null;
                const repeated = submitted && duplicates.has(index);
                return (
                  <TableRow key={line.key}>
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
                        aria-invalid={bad}
                        onChange={(event) =>
                          updateLine(line.key, { qty: event.target.value })
                        }
                      />
                      {bad && (
                        <p
                          role="alert"
                          className="text-destructive mt-1 text-xs"
                        >
                          {t('problems.qty', { max: MAX_WRITE_OFF_QTY })}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="align-top">
                      <Select
                        value={line.reason}
                        onValueChange={(value) =>
                          updateLine(line.key, {
                            reason: value as WriteOffReason,
                          })
                        }
                      >
                        <SelectTrigger
                          className="w-44"
                          aria-label={`${t('columns.reason')}: ${line.sku}`}
                          aria-invalid={repeated}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {WRITE_OFF_REASONS.map((reason) => (
                            <SelectItem key={reason} value={reason}>
                              {reasons(reason)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {repeated && (
                        <p
                          role="alert"
                          className="text-destructive mt-1 text-xs"
                        >
                          {t('problems.duplicate')}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="align-top">
                      <BatchSelect
                        locationId={locationId}
                        variantId={line.variantId}
                        sku={line.sku}
                        value={line.batchId}
                        showCosts={showCosts}
                        onChange={(batchId) =>
                          updateLine(line.key, { batchId })
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`${common('delete')}: ${line.sku}`}
                        onClick={() =>
                          setLines((current) =>
                            current.filter((other) => other.key !== line.key),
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
          disabled={pending || (Boolean(writeOff) && !dirty)}
        >
          {submitLabel}
        </Button>
        {actions?.({ dirty })}
      </div>
      {/* Products already on the document stay on offer: the same one may be written off for another reason. */}
      <VariantPicker
        open={picking}
        onOpenChange={setPicking}
        excludeVariantIds={[]}
        onPick={addLine}
      />
    </form>
  );
}

interface BatchSelectProps {
  locationId: string;
  variantId: string;
  sku: string;
  /** The chosen batch, '' for oldest first. */
  value: string;
  showCosts: boolean;
  onChange: (batchId: string) => void;
}

/** "Oldest first" or one of the open batches of the variant at the location (the first 50). */
function BatchSelect({
  locationId,
  variantId,
  sku,
  value,
  showCosts,
  onChange,
}: BatchSelectProps) {
  const t = useTranslations('writeOffs.form');
  const format = useFormatter();
  const formatMoney = useFormatMoney();
  const currency = useCurrency();
  const open = useOpenBatches(locationId, variantId);
  const date = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium' });

  const loaded = open.data ?? null;
  const batches = loaded?.batches ?? [];
  // A saved choice that is no longer open (sold or written off since) stays visible.
  const missing =
    value !== '' && loaded !== null && !batches.some((b) => b.id === value);

  return (
    <div className="flex flex-col gap-1">
      <Select
        value={value === '' ? FIFO : value}
        disabled={locationId === ''}
        onValueChange={(next) => onChange(next === FIFO ? '' : next)}
      >
        <SelectTrigger
          className="w-64"
          aria-label={`${t('columns.batch')}: ${sku}`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FIFO}>{t('fifo')}</SelectItem>
          {missing && (
            <SelectItem value={value}>
              {t('batchClosed', { id: value.slice(0, 8) })}
            </SelectItem>
          )}
          {batches.map((batch) => (
            <SelectItem key={batch.id} value={batch.id}>
              {t('batchOption', {
                date: date(batch.receivedAt),
                left: batch.qtyRemaining,
              })}
              {showCosts && batch.unitCost !== null
                ? ` · ${formatMoney(batch.unitCost, currency)}`
                : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {loaded?.more && (
        <p className="text-muted-foreground text-xs">{t('moreBatches')}</p>
      )}
      {open.isSuccess && open.data === null && (
        <p className="text-destructive text-xs">{t('batchesFailed')}</p>
      )}
    </div>
  );
}
