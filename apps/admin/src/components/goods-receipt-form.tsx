import { type FormEvent, type ReactNode, useState } from 'react';
import { useFormatMoney } from '@flower/i18n/react';
import { minorToDecimal } from '@flower/i18n';
import { Trash2 } from 'lucide-react';
import { useTranslations } from 'use-intl';
import {
  type PickedVariant,
  VariantPicker,
} from '#/components/documents/variant-picker';
import { type SupplierRef, SupplierPicker } from '#/components/supplier-picker';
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
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { Textarea } from '#/components/ui/textarea';
import {
  receivedAtForSave,
  isInFuture,
  toDateTimeLocal,
} from '#/documents/datetime';
import { useCurrency } from '#/documents/currency';
import { parseCost } from '#/documents/money';
import { documentTotal, lineTotal } from '#/documents/totals';
import type { GoodsReceipt } from '#/server/goods-receipts.functions';

const MAX_QTY = 1_000_000;

interface LineState {
  variantId: string;
  sku: string;
  productName: string;
  /** Raw text of the fields, parsed on submit. */
  qty: string;
  cost: string;
}

/** What the form hands over once its own checks pass. Empty optional fields are `null`; money is minor units as a string. */
export interface ReceiptFormValues {
  supplierId: string;
  locationId: string;
  supplierDocument: string | null;
  receivedAt: string | null;
  note: string | null;
  items: { variantId: string; qty: number; unitCost: string }[];
}

interface LocationOption {
  id: string;
  name: string;
}

interface GoodsReceiptFormProps {
  /** The draft being edited, or nothing for a new receipt. */
  receipt?: GoodsReceipt;
  /** Locations to choose from (the user's active ones). */
  locations: LocationOption[];
  /** Every location (archived too), to name a saved location the user can no longer pick. */
  allLocations?: LocationOption[];
  submitLabel: string;
  pending: boolean;
  onSubmit: (values: ReceiptFormValues) => void;
  /** Extra buttons next to Save (Post, Cancel); `dirty` is true while there are unsaved changes. */
  actions?: (state: { dirty: boolean }) => ReactNode;
}

function parseQty(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,7}$/.test(value)) return null;
  const qty = Number(value);
  return qty >= 1 && qty <= MAX_QTY ? qty : null;
}

function snapshot(fields: {
  supplierId: string | undefined;
  locationId: string;
  supplierDocument: string;
  receivedAt: string;
  note: string;
  lines: LineState[];
}): string {
  return JSON.stringify([
    fields.supplierId,
    fields.locationId,
    fields.supplierDocument.trim(),
    fields.receivedAt,
    fields.note.trim(),
    fields.lines.map((line) => [
      line.variantId,
      line.qty.trim(),
      line.cost.trim(),
    ]),
  ]);
}

/**
 * Header and lines of a goods receipt, for "new receipt" and "edit draft".
 * Problems appear after the first Save attempt and then follow the inputs.
 * Prices are typed as text and parsed with `parseCost`; totals are `bigint`.
 */
export function GoodsReceiptForm({
  receipt,
  locations,
  allLocations = [],
  submitLabel,
  pending,
  onSubmit,
  actions,
}: GoodsReceiptFormProps) {
  const t = useTranslations('goodsReceipts.form');
  const money = useTranslations('documents.money');
  const common = useTranslations('common');
  const formatMoney = useFormatMoney();
  const currency = useCurrency();

  const [supplier, setSupplier] = useState<SupplierRef | null>(
    receipt ? { id: receipt.supplier.id, name: receipt.supplier.name } : null,
  );
  const [locationId, setLocationId] = useState(
    receipt?.locationId ?? locations[0]?.id ?? '',
  );
  const [supplierDocument, setSupplierDocument] = useState(
    receipt?.supplierDocument ?? '',
  );
  const [receivedAt, setReceivedAt] = useState(
    receipt?.receivedAt ? toDateTimeLocal(receipt.receivedAt) : '',
  );
  const [note, setNote] = useState(receipt?.note ?? '');
  const [lines, setLines] = useState<LineState[]>(() =>
    (receipt?.items ?? []).map((item) => ({
      variantId: item.variantId,
      sku: item.sku,
      productName: item.productName,
      qty: String(item.qty),
      cost: minorToDecimal(BigInt(item.unitCost), 2),
    })),
  );
  const [picking, setPicking] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  // The state the form started from; a saved draft remounts the form with new values.
  const [initialSnapshot] = useState(() =>
    snapshot({
      supplierId: supplier?.id,
      locationId,
      supplierDocument,
      receivedAt,
      note,
      lines,
    }),
  );
  const dirty =
    snapshot({
      supplierId: supplier?.id,
      locationId,
      supplierDocument,
      receivedAt,
      note,
      lines,
    }) !== initialSnapshot;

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

  const parsed = lines.map((line) => {
    const qty = parseQty(line.qty);
    const cost = parseCost(line.cost, currency);
    return { qty, cost };
  });
  const total = documentTotal(
    parsed.flatMap(({ qty, cost }) =>
      qty !== null && cost.ok ? [{ qty, unitCost: cost.amount }] : [],
    ),
  );
  const receivedAtIso = receivedAtForSave(receivedAt, receipt?.receivedAt);
  const futureDate = receivedAtIso !== null && isInFuture(receivedAtIso);
  const linesValid = parsed.every(({ qty, cost }) => qty !== null && cost.ok);
  const valid =
    supplier !== null &&
    locationId !== '' &&
    lines.length > 0 &&
    linesValid &&
    !futureDate;

  function addLine(variant: PickedVariant) {
    setLines((current) => [...current, { ...variant, qty: '1', cost: '' }]);
  }

  function updateLine(index: number, change: Partial<LineState>) {
    setLines((current) =>
      current.map((line, i) => (i === index ? { ...line, ...change } : line)),
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (!valid || !supplier) return;
    onSubmit({
      supplierId: supplier.id,
      locationId,
      supplierDocument: supplierDocument.trim() || null,
      receivedAt: receivedAtIso,
      note: note.trim() || null,
      items: lines.flatMap((line, index) => {
        const { qty, cost } = parsed[index] ?? { qty: null, cost: null };
        return qty !== null && cost?.ok
          ? [
              {
                variantId: line.variantId,
                qty,
                unitCost: cost.amount.toString(),
              },
            ]
          : [];
      }),
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="receipt-supplier">{t('supplier')}</Label>
          <SupplierPicker
            id="receipt-supplier"
            value={supplier}
            onChange={setSupplier}
            invalid={submitted && supplier === null}
          />
          {submitted && supplier === null && (
            <p role="alert" className="text-destructive text-sm">
              {t('problems.supplier')}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="receipt-location">{t('location')}</Label>
          <Select value={locationId} onValueChange={setLocationId}>
            <SelectTrigger
              id="receipt-location"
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
        <div className="flex flex-col gap-2">
          <Label htmlFor="receipt-document">{t('supplierDocument')}</Label>
          <Input
            id="receipt-document"
            value={supplierDocument}
            maxLength={100}
            onChange={(event) => setSupplierDocument(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="receipt-received-at">{t('receivedAt')}</Label>
          <Input
            id="receipt-received-at"
            type="datetime-local"
            value={receivedAt}
            aria-invalid={submitted && futureDate}
            onChange={(event) => setReceivedAt(event.target.value)}
          />
          <p className="text-muted-foreground text-sm">{t('receivedAtHint')}</p>
          {submitted && futureDate && (
            <p role="alert" className="text-destructive text-sm">
              {t('problems.receivedAtFuture')}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Label htmlFor="receipt-note">{t('note')}</Label>
          <Textarea
            id="receipt-note"
            value={note}
            maxLength={2000}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </div>

      <section aria-labelledby="receipt-lines" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-4">
          <h2 id="receipt-lines" className="text-lg font-medium">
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
                <TableHead>{t('columns.unitCost')}</TableHead>
                <TableHead className="text-right">
                  {t('columns.lineTotal')}
                </TableHead>
                <TableHead>
                  <span className="sr-only">{common('delete')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line, index) => {
                const { qty, cost } = parsed[index] ?? {
                  qty: null,
                  cost: { ok: false as const, problem: 'invalid' as const },
                };
                const qtyBad = submitted && qty === null;
                const costBad = submitted && !cost.ok;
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
                          updateLine(index, { qty: event.target.value })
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
                    <TableCell className="align-top">
                      <Input
                        inputMode="decimal"
                        className="w-32"
                        value={line.cost}
                        aria-label={`${t('columns.unitCost')}: ${line.sku}`}
                        aria-invalid={costBad}
                        onChange={(event) =>
                          updateLine(index, { cost: event.target.value })
                        }
                      />
                      {costBad && !cost.ok && (
                        <p
                          role="alert"
                          className="text-destructive mt-1 text-xs"
                        >
                          {money(cost.problem)}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {qty !== null && cost.ok
                        ? formatMoney(lineTotal(qty, cost.amount), currency)
                        : '—'}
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
            <TableFooter>
              <TableRow>
                <TableCell colSpan={4} className="font-medium">
                  {t('total')}
                </TableCell>
                <TableCell className="text-right font-medium">
                  {formatMoney(total, currency)}
                </TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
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
          disabled={pending || (Boolean(receipt) && !dirty)}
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
