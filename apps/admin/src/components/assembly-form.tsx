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
import type { Assembly } from '#/server/assemblies.functions';
import {
  MAX_ASSEMBLY_LINES,
  MAX_ASSEMBLY_QTY,
  parseBouquets,
} from '#/stock/assemblies';

interface LineState {
  variantId: string;
  sku: string;
  productName: string;
  /** Raw text of the field, parsed on submit. */
  qty: string;
}

/** What the form hands over once its own checks pass. An empty note is `null`. */
export interface AssemblyFormValues {
  locationId: string;
  note: string | null;
  items: { variantId: string; qty: number }[];
}

interface LocationOption {
  id: string;
  name: string;
}

interface AssemblyFormProps {
  /** The draft being edited, or nothing for a new assembly. */
  assembly?: Assembly;
  /** Locations to choose from (the user's active ones). */
  locations: LocationOption[];
  /** Every location (archived too), to name a saved location the user can no longer pick. */
  allLocations?: LocationOption[];
  submitLabel: string;
  pending: boolean;
  onSubmit: (values: AssemblyFormValues) => void;
  /** Extra buttons next to Save (Post, Cancel); `dirty` is true while there are unsaved changes. */
  actions?: (state: { dirty: boolean }) => ReactNode;
  /** Rendered under the buttons (the components preview), which needs to know about unsaved changes. */
  below?: (state: { dirty: boolean }) => ReactNode;
}

function snapshot(fields: {
  locationId: string;
  note: string;
  lines: LineState[];
}): string {
  return JSON.stringify([
    fields.locationId,
    fields.note.trim(),
    fields.lines.map((line) => [line.variantId, line.qty.trim()]),
  ]);
}

/**
 * Header and lines of a bouquet assembly, for "new assembly" and "edit
 * draft". Only stocked kits can be picked, each once. Component quantities
 * are computed by the API from the saved draft, not here.
 */
export function AssemblyForm({
  assembly,
  locations,
  allLocations = [],
  submitLabel,
  pending,
  onSubmit,
  actions,
  below,
}: AssemblyFormProps) {
  const t = useTranslations('assemblies.form');
  const common = useTranslations('common');

  const [locationId, setLocationId] = useState(
    assembly?.locationId ?? locations[0]?.id ?? '',
  );
  const [note, setNote] = useState(assembly?.note ?? '');
  const [lines, setLines] = useState<LineState[]>(() =>
    (assembly?.items ?? []).map((item) => ({
      variantId: item.variantId,
      sku: item.sku,
      productName: item.productName,
      qty: String(item.qty),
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

  const qtys = lines.map((line) => parseBouquets(line.qty));
  const valid =
    locationId !== '' && lines.length > 0 && qtys.every((qty) => qty !== null);

  function addLine(variant: PickedVariant) {
    setLines((current) => [...current, { ...variant, qty: '' }]);
  }

  function updateLine(index: number, change: Partial<LineState>) {
    setLines((current) =>
      current.map((line, i) => (i === index ? { ...line, ...change } : line)),
    );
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
        return qty === null ? [] : [{ variantId: line.variantId, qty }];
      }),
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="assembly-location">{t('location')}</Label>
          <Select value={locationId} onValueChange={setLocationId}>
            <SelectTrigger
              id="assembly-location"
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
          <Label htmlFor="assembly-note">{t('note')}</Label>
          <Textarea
            id="assembly-note"
            value={note}
            maxLength={2000}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </div>

      <section aria-labelledby="assembly-lines" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id="assembly-lines" className="text-lg font-medium">
            {t('lines')}
          </h2>
          <Button
            type="button"
            variant="outline"
            disabled={lines.length >= MAX_ASSEMBLY_LINES}
            onClick={() => setPicking(true)}
          >
            {t('addKit')}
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
                <TableHead>{t('columns.kit')}</TableHead>
                <TableHead>{t('columns.sku')}</TableHead>
                <TableHead>{t('columns.bouquets')}</TableHead>
                <TableHead>
                  <span className="sr-only">{common('delete')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line, index) => {
                const bad = submitted && qtys[index] === null;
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
                        aria-label={`${t('columns.bouquets')}: ${line.sku}`}
                        aria-invalid={bad}
                        onChange={(event) =>
                          updateLine(index, { qty: event.target.value })
                        }
                      />
                      {bad && (
                        <p
                          role="alert"
                          className="text-destructive mt-1 text-xs"
                        >
                          {t('problems.bouquets', { max: MAX_ASSEMBLY_QTY })}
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
          disabled={pending || (Boolean(assembly) && !dirty)}
        >
          {submitLabel}
        </Button>
        {actions?.({ dirty })}
      </div>
      {below?.({ dirty })}
      <VariantPicker
        open={picking}
        onOpenChange={setPicking}
        kitType="stocked"
        excludeVariantIds={lines.map((line) => line.variantId)}
        onPick={addLine}
      />
    </form>
  );
}
