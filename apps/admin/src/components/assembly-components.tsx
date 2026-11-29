import { useTranslations } from 'use-intl';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import type { AssemblyItem } from '#/server/assemblies.functions';
import { summarizeComponents } from '#/stock/assemblies';

interface AssemblyComponentsProps {
  items: readonly AssemblyItem[];
  /** The form has unsaved changes: the list shows the saved draft and says so. */
  dirty: boolean;
}

/**
 * "Components needed" of a draft (or cancelled) assembly: what posting would
 * take off stock under the current recipe, per kit and in total per
 * component. The API computes the quantities; the total is summed here.
 */
export function AssemblyComponents({ items, dirty }: AssemblyComponentsProps) {
  const t = useTranslations('assemblies.components');
  const totals = summarizeComponents(items);
  if (items.length === 0) return null;

  return (
    <section
      aria-labelledby="assembly-components"
      className="flex flex-col gap-4"
    >
      <div>
        <h2 id="assembly-components" className="text-lg font-medium">
          {t('title')}
        </h2>
        <p className="text-muted-foreground text-sm">{t('description')}</p>
        {dirty && (
          <p role="status" className="text-sm">
            {t('dirty')}
          </p>
        )}
      </div>
      {items.map((item) => (
        <div key={item.id} className="flex flex-col gap-2">
          <h3 className="font-medium">
            {t('perKit', {
              name: item.productName,
              sku: item.sku,
              count: item.qty,
            })}
          </h3>
          {item.components.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t('empty')}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('columns.component')}</TableHead>
                  <TableHead>{t('columns.sku')}</TableHead>
                  <TableHead className="text-right">
                    {t('columns.perBouquet')}
                  </TableHead>
                  <TableHead className="text-right">
                    {t('columns.qty')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {item.components.map((component) => (
                  <TableRow key={component.variantId}>
                    <TableCell className="font-medium">
                      {component.productName}
                    </TableCell>
                    <TableCell>{component.sku}</TableCell>
                    <TableCell className="text-right">
                      {component.qtyPerKit}
                    </TableCell>
                    <TableCell className="text-right">
                      {component.qty}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      ))}
      {totals.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="font-medium">{t('total')}</h3>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.component')}</TableHead>
                <TableHead>{t('columns.sku')}</TableHead>
                <TableHead className="text-right">{t('columns.qty')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {totals.map((total) => (
                <TableRow key={total.variantId}>
                  <TableCell className="font-medium">
                    {total.productName}
                  </TableCell>
                  <TableCell>{total.sku}</TableCell>
                  <TableCell className="text-right">{total.qty}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
