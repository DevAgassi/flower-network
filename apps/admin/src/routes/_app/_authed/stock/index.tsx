import { useState } from 'react';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { X } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';
import { BalancesTab, BatchesTab, MovementsTab } from '#/components/stock-tabs';
import { Button } from '#/components/ui/button';
import { Label } from '#/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select';
import { accessibleLocations } from '#/locations/accessible';
import { listLocations } from '#/server/locations.functions';

const TABS = ['balances', 'batches', 'movements'] as const;
type Tab = (typeof TABS)[number];

const searchSchema = z.object({
  locationId: z.uuid().optional().catch(undefined),
  tab: z.enum(TABS).optional().catch(undefined),
  variantId: z.uuid().optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/stock/')({
  validateSearch: searchSchema,
  loader: () => listLocations({ data: { includeArchived: false } }),
  component: Stock,
});

function Stock() {
  const allLocations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('stock');
  // The SKU of the variant being filtered, known only when it was picked from a balances row.
  const [picked, setPicked] = useState<{
    variantId: string;
    sku: string;
  } | null>(null);

  const locations = accessibleLocations(allLocations, me.locations);
  // An unknown or foreign `locationId` falls back to the first location of the user.
  const location =
    locations.find((candidate) => candidate.id === search.locationId) ??
    locations[0];
  const tab: Tab = search.tab ?? 'balances';

  function setSearch(next: Partial<typeof search>) {
    void navigate({ search: (current) => ({ ...current, ...next }) });
  }

  if (!location) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('noLocations')}</p>
      </div>
    );
  }

  const sku =
    picked && picked.variantId === search.variantId ? picked.sku : null;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="stock-location">{t('location')}</Label>
        <Select
          value={location.id}
          onValueChange={(locationId) =>
            // Another location has other variants: the filter does not carry over.
            setSearch({ locationId, variantId: undefined })
          }
        >
          <SelectTrigger id="stock-location" className="w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {locations.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div role="group" aria-label={t('tabs.label')} className="flex gap-2">
        {TABS.map((option) => (
          <Button
            key={option}
            variant={tab === option ? 'default' : 'outline'}
            aria-pressed={tab === option}
            onClick={() =>
              setSearch({
                tab: option,
                variantId: option === 'balances' ? undefined : search.variantId,
              })
            }
          >
            {t(`tabs.${option}`)}
          </Button>
        ))}
      </div>
      {tab !== 'balances' && search.variantId && (
        <div>
          <Button
            variant="secondary"
            size="sm"
            aria-label={t('clearVariant')}
            onClick={() => setSearch({ variantId: undefined })}
          >
            {sku ? t('filteredBySku', { sku }) : t('filteredByVariant')}
            <X />
          </Button>
        </div>
      )}
      {tab === 'balances' && (
        <BalancesTab
          key={`balances:${location.id}`}
          locationId={location.id}
          onOpenVariant={(target, variant) => {
            setPicked(variant);
            setSearch({ tab: target, variantId: variant.variantId });
          }}
        />
      )}
      {tab === 'batches' && (
        <BatchesTab
          key={`batches:${location.id}:${search.variantId ?? ''}`}
          locationId={location.id}
          variantId={search.variantId}
          permissions={me.permissions}
        />
      )}
      {tab === 'movements' && (
        <MovementsTab
          key={`movements:${location.id}:${search.variantId ?? ''}`}
          locationId={location.id}
          variantId={search.variantId}
          permissions={me.permissions}
        />
      )}
    </div>
  );
}
