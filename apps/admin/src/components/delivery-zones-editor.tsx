import { type FormEvent, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { useCurrency } from '#/documents/currency';
import {
  type DeliveryZone,
  emptyZone,
  formToZones,
  MAX_ZONES,
  type ZoneForm,
  type ZoneProblem,
  zonesToForm,
} from '#/locations/delivery-zones';
import type { ApiError } from '#/server/failure';
import { replaceDeliveryZones } from '#/server/locations.functions';

interface DeliveryZonesEditorProps {
  locationId: string;
  zones: DeliveryZone[];
}

/**
 * Radius bands around the store with a delivery cost and a minimum goods
 * total; saved as a whole set. No rows = the store does not deliver.
 */
export function DeliveryZonesEditor({
  locationId,
  zones,
}: DeliveryZonesEditorProps) {
  const t = useTranslations('locations.zones');
  const common = useTranslations('common');
  const currency = useCurrency();
  const replace = useServerFn(replaceDeliveryZones);
  const [rows, setRows] = useState<ZoneForm[]>(() =>
    zonesToForm(zones, currency),
  );
  const [problems, setProblems] = useState<
    { key: string; problem: ZoneProblem }[]
  >([]);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  function patch(key: string, next: Partial<ZoneForm>) {
    setSaved(false);
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...next } : row)),
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    setError(null);
    const parsed = formToZones(rows, currency);
    if (!parsed.ok) {
      setProblems(parsed.problems);
      return;
    }
    setProblems([]);
    setPending(true);
    try {
      const result = await replace({
        data: { id: locationId, zones: parsed.zones },
      });
      if (result.ok) {
        setRows(zonesToForm(result.zones.zones, currency));
        setSaved(true);
      } else {
        setError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  const problemsOf = (key: string) =>
    problems.filter((p) => p.key === key).map((p) => p.problem);

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="flex max-w-xl flex-col gap-3"
      aria-labelledby="delivery-zones-title"
    >
      <div>
        <h2 id="delivery-zones-title" className="text-lg font-semibold">
          {t('title')}
        </h2>
        <p className="text-muted-foreground text-sm">{t('hint')}</p>
      </div>
      <FormError error={error} />
      {rows.length === 0 ? (
        <p className="text-sm">{t('empty')}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="text-muted-foreground grid grid-cols-[1fr_1fr_1fr_auto] gap-2 text-sm">
            <span>{t('radius')}</span>
            <span>{t('cost', { currency })}</span>
            <span>{t('minOrderTotal', { currency })}</span>
            <span className="sr-only">{t('remove')}</span>
          </div>
          {rows.map((row, index) => {
            const rowProblems = problemsOf(row.key);
            const label = (field: string) =>
              t('fieldLabel', { field, number: index + 1 });
            return (
              <div key={row.key} className="flex flex-col gap-1">
                <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2">
                  <Input
                    aria-label={label(t('radius'))}
                    inputMode="decimal"
                    value={row.radiusKm}
                    aria-invalid={rowProblems.some((p) =>
                      p.startsWith('radius'),
                    )}
                    onChange={(e) =>
                      patch(row.key, { radiusKm: e.target.value })
                    }
                  />
                  <Input
                    aria-label={label(t('cost', { currency }))}
                    inputMode="decimal"
                    value={row.cost}
                    aria-invalid={rowProblems.some((p) => p.startsWith('cost'))}
                    onChange={(e) => patch(row.key, { cost: e.target.value })}
                  />
                  <Input
                    aria-label={label(t('minOrderTotal', { currency }))}
                    inputMode="decimal"
                    placeholder="0"
                    value={row.minOrderTotal}
                    aria-invalid={rowProblems.some((p) => p.startsWith('min'))}
                    onChange={(e) =>
                      patch(row.key, { minOrderTotal: e.target.value })
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={t('removeZone', { number: index + 1 })}
                    onClick={() => {
                      setSaved(false);
                      setRows((current) =>
                        current.filter((r) => r.key !== row.key),
                      );
                    }}
                  >
                    {t('remove')}
                  </Button>
                </div>
                {rowProblems.map((problem) => (
                  <p key={problem} className="text-destructive text-sm">
                    {t(`problems.${problem}`)}
                  </p>
                ))}
              </div>
            );
          })}
        </div>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={rows.length >= MAX_ZONES}
          onClick={() => {
            setSaved(false);
            setRows((current) => [...current, emptyZone()]);
          }}
        >
          {t('add')}
        </Button>
        <Button type="submit" disabled={pending}>
          {common('save')}
        </Button>
      </div>
      {saved && !error && (
        <Alert role="status">
          <AlertDescription>{t('saved')}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}
