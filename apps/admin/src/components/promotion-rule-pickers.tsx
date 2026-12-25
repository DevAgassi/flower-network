import { useTranslations } from 'use-intl';
import { nestTaxons, type TaxonNode } from '#/catalog/tree';
import { Button } from '#/components/ui/button';
import { Checkbox } from '#/components/ui/checkbox';
import { Label } from '#/components/ui/label';
import type { Location } from '#/server/locations.functions';
import type { CategoryTree } from '#/server/taxonomies.functions';

function toggled(ids: string[], id: string, checked: boolean): string[] {
  if (checked) return ids.includes(id) ? ids : [...ids, id];
  return ids.filter((other) => other !== id);
}

interface TaxonPickerProps {
  ids: string[];
  trees: readonly CategoryTree[];
  /** Most categories that can be chosen; no limit when absent. */
  max?: number;
  onChange: (ids: string[]) => void;
}

/** Categories of a rule or an article: a checkbox tree per taxonomy. Selected ids no tree holds show as unknown and can be removed. */
export function TaxonPicker({ ids, trees, max, onChange }: TaxonPickerProps) {
  const t = useTranslations('promotions.form.taxons');
  const common = useTranslations('common');
  const known = new Set(trees.flatMap((tree) => tree.taxons.map((x) => x.id)));
  const unknown = ids.filter((id) => !known.has(id));
  const nonEmpty = trees.filter((tree) => tree.taxons.length > 0);

  function renderNodes(nodes: TaxonNode[]) {
    return (
      <ul className="flex flex-col gap-2">
        {nodes.map(({ taxon, children }) => (
          <li key={taxon.id} className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Checkbox
                id={`promo-taxon-${taxon.id}`}
                checked={ids.includes(taxon.id)}
                disabled={
                  max !== undefined &&
                  ids.length >= max &&
                  !ids.includes(taxon.id)
                }
                onCheckedChange={(checked) =>
                  onChange(toggled(ids, taxon.id, checked === true))
                }
              />
              <Label htmlFor={`promo-taxon-${taxon.id}`}>{taxon.name}</Label>
            </div>
            {children.length > 0 && (
              <div className="ml-6">{renderNodes(children)}</div>
            )}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {nonEmpty.length === 0 && unknown.length === 0 && (
        <p className="text-muted-foreground text-sm">{t('none')}</p>
      )}
      {nonEmpty.map(({ taxonomy, taxons }) => (
        <fieldset key={taxonomy.id} className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">{taxonomy.name}</legend>
          {renderNodes(nestTaxons(taxons))}
        </fieldset>
      ))}
      {unknown.map((id) => (
        <div key={id} className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground text-sm italic">
            {t('unknown')}
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onChange(toggled(ids, id, false))}
          >
            {common('delete')}
          </Button>
        </div>
      ))}
    </div>
  );
}

interface LocationPickerProps {
  ids: string[];
  locations: Location[];
  onChange: (ids: string[]) => void;
}

/** Stores of a rule: a checkbox per location. Archived locations are offered only while selected. */
export function LocationPicker({
  ids,
  locations,
  onChange,
}: LocationPickerProps) {
  const t = useTranslations('promotions.form.locations');
  const common = useTranslations('common');
  const shown = locations.filter(
    (location) => location.status === 'active' || ids.includes(location.id),
  );
  const known = new Set(locations.map((location) => location.id));
  const unknown = ids.filter((id) => !known.has(id));

  return (
    <div className="flex flex-col gap-2">
      {shown.length === 0 && unknown.length === 0 && (
        <p className="text-muted-foreground text-sm">{t('none')}</p>
      )}
      {shown.map((location) => (
        <div key={location.id} className="flex items-center gap-2">
          <Checkbox
            id={`promo-location-${location.id}`}
            checked={ids.includes(location.id)}
            onCheckedChange={(checked) =>
              onChange(toggled(ids, location.id, checked === true))
            }
          />
          <Label htmlFor={`promo-location-${location.id}`}>
            {location.status === 'active'
              ? location.name
              : t('archived', { name: location.name })}
          </Label>
        </div>
      ))}
      {unknown.map((id) => (
        <div key={id} className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground text-sm italic">
            {t('unknown')}
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onChange(toggled(ids, id, false))}
          >
            {common('delete')}
          </Button>
        </div>
      ))}
    </div>
  );
}
