import { type FormEvent, type ReactNode, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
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
import type { StockCount } from '#/server/stock-counts.functions';
import { type StockItem, listStock } from '#/server/stock.functions';
import {
  MAX_COUNTED_QTY,
  MAX_COUNT_LINES,
  countDifference,
  parseCounted,
  stockToAdd,
} from '#/stock/counts';
import { formatSignedQty } from '#/stock/labels';

interface LineState {
  variantId: string;
  sku: string;
  productName: string;
  /** Raw text of the fields, parsed on submit. */
  counted: string;
  reason: string;
}

/** What the form hands over once its own checks pass. An empty note is `null`, an empty reason is left out. */
export interface CountFormValues {
  locationId: string;
  note: string | null;
  items: { variantId: string; countedQty: number; reason?: string }[];
}

interface LocationOption {
  id: string;
  name: string;
}

interface StockCountFormProps {
  /** The draft being edited, or nothing for a new count. */
  count?: StockCount;
  /** Locations to choose from (the user's active ones). */
  locations: LocationOption[];
  /** Every location (archived too), to name a saved location the user can no longer pick. */
  allLocations?: LocationOption[];
  submitLabel: string;
  pending: boolean;
  onSubmit: (values: CountFormValues) => void;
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
      line.counted.trim(),
      line.reason.trim(),
    ]),
  ]);
}

/**
 * Header and lines of a stock count, for "new count" and "edit draft".
 * Expected quantities come from the saved draft only (the API reads them at
 * save), so the difference shows for saved lines and "—" for new ones.
 * "Add all stock" fills the lines with the location's shelf, counted empty.
 */
export function StockCountForm({
  count,
  locations,
  allLocations = [],
  submitLabel,
  pending,
  onSubmit,
  actions,
}: StockCountFormProps) {
  const t = useTranslations('stockCounts.form');
  const common = useTranslations('common');
  const fetchStock = useServerFn(listStock);

  const [locationId, setLocationId] = useState(
    count?.locationId ?? locations[0]?.id ?? '',
  );
  const [note, setNote] = useState(count?.note ?? '');
  const [lines, setLines] = useState<LineState[]>(() =>
    (count?.items ?? []).map((item) => ({
      variantId: item.variantId,
      sku: item.sku,
      productName: item.productName,
      counted: String(item.countedQty),
      reason: item.reason ?? '',
    })),
  );
  const [picking, setPicking] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addStatus, setAddStatus] = useState<
    | { kind: 'done'; added: number; truncated: boolean }
    | { kind: 'failed' }
    | null
  >(null);
  // The state the form started from; a saved draft remounts the form with new values.
  const [initialSnapshot] = useState(() =>
    snapshot({ locationId, note, lines }),
  );
  const dirty = snapshot({ locationId, note, lines }) !== initialSnapshot;

  // Expected quantities are valid only for the saved location; a new location re-reads them at save.
  const expectedByVariant = new Map(
    count && count.locationId === locationId
      ? count.items.map((item) => [item.variantId, item.expectedQty] as const)
      : [],
  );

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

  const counted = lines.map((line) => parseCounted(line.counted));
  const valid =
    locationId !== '' &&
    lines.length > 0 &&
    counted.every((qty) => qty !== null);

  function addLine(variant: PickedVariant) {
    setLines((current) => [
      ...current,
      { ...variant, counted: '', reason: '' },
    ]);
  }

  function updateLine(index: number, change: Partial<LineState>) {
    setLines((current) =>
      current.map((line, i) => (i === index ? { ...line, ...change } : line)),
    );
  }

  /** Loads every page of the location's stock and adds the variants on the shelf that are not on the form yet. */
  async function addAllStock() {
    setAdding(true);
    setAddStatus(null);
    try {
      const onForm = new Set(lines.map((line) => line.variantId));
      const room = MAX_COUNT_LINES - lines.length;
      const stock: StockItem[] = [];
      let cursor: string | undefined;
      let truncated = false;
      do {
        const answer = await fetchStock({ data: { locationId, cursor } });
        if (!answer.ok) {
          setAddStatus({ kind: 'failed' });
          return;
        }
        stock.push(...answer.page.items);
        cursor = answer.page.nextCursor ?? undefined;
        truncated = stockToAdd(stock, onForm, room).truncated;
      } while (cursor && !truncated);
      const { add } = stockToAdd(stock, onForm, room);
      setLines((current) => [
        ...current,
        ...add.map((item) => ({
          variantId: item.variantId,
          sku: item.sku,
          productName: item.productName,
          counted: '',
          reason: '',
        })),
      ]);
      setAddStatus({ kind: 'done', added: add.length, truncated });
    } catch {
      setAddStatus({ kind: 'failed' });
    } finally {
      setAdding(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (!valid) return;
    onSubmit({
      locationId,
      note: note.trim() || null,
      items: lines.flatMap((line, index) => {
        const qty = counted[index] ?? null;
        if (qty === null) return [];
        const reason = line.reason.trim();
        return [
          {
            variantId: line.variantId,
            countedQty: qty,
            ...(reason ? { reason } : {}),
          },
        ];
      }),
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="count-location">{t('location')}</Label>
          <Select value={locationId} onValueChange={setLocationId}>
            <SelectTrigger
              id="count-location"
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
          <Label htmlFor="count-note">{t('note')}</Label>
          <Textarea
            id="count-note"
            value={note}
            maxLength={2000}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </div>

      <section aria-labelledby="count-lines" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id="count-lines" className="text-lg font-medium">
            {t('lines')}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={locationId === '' || adding}
              onClick={() => void addAllStock()}
            >
              {t('addAll')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setPicking(true)}
            >
              {t('addProduct')}
            </Button>
          </div>
        </div>
        {locationId === '' && (
          <p className="text-muted-foreground text-sm">
            {t('addAllNeedsLocation')}
          </p>
        )}
        <p role="status" className="text-sm">
          {addStatus?.kind === 'done' && (
            <>
              {t('addAllDone', { count: addStatus.added })}
              {addStatus.truncated &&
                ` ${t('addAllTruncated', { max: MAX_COUNT_LINES })}`}
            </>
          )}
          {addStatus?.kind === 'failed' && (
            <span className="text-destructive">{t('addAllFailed')}</span>
          )}
        </p>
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
                <TableHead className="text-right">
                  {t('columns.expected')}
                </TableHead>
                <TableHead>{t('columns.counted')}</TableHead>
                <TableHead className="text-right">
                  {t('columns.difference')}
                </TableHead>
                <TableHead>{t('columns.reason')}</TableHead>
                <TableHead>
                  <span className="sr-only">{common('delete')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line, index) => {
                const qty = counted[index] ?? null;
                const expected = expectedByVariant.get(line.variantId) ?? null;
                const difference = countDifference(qty, expected);
                const bad = submitted && qty === null;
                return (
                  <TableRow key={line.variantId}>
                    <TableCell className="font-medium">
                      {line.productName}
                    </TableCell>
                    <TableCell>{line.sku}</TableCell>
                    <TableCell className="text-right">
                      {expected ?? '—'}
                    </TableCell>
                    <TableCell className="align-top">
                      <Input
                        inputMode="numeric"
                        className="w-24"
                        value={line.counted}
                        aria-label={`${t('columns.counted')}: ${line.sku}`}
                        aria-invalid={bad}
                        onChange={(event) =>
                          updateLine(index, { counted: event.target.value })
                        }
                      />
                      {bad && (
                        <p
                          role="alert"
                          className="text-destructive mt-1 text-xs"
                        >
                          {t('problems.counted', { max: MAX_COUNTED_QTY })}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {difference === null ? '—' : formatSignedQty(difference)}
                    </TableCell>
                    <TableCell className="align-top">
                      <Input
                        className="w-56"
                        value={line.reason}
                        maxLength={500}
                        aria-label={`${t('columns.reason')}: ${line.sku}`}
                        onChange={(event) =>
                          updateLine(index, { reason: event.target.value })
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
        <Button type="submit" disabled={pending || (Boolean(count) && !dirty)}>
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
