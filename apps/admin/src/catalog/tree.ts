import type { ApiSchemas } from '@flower/api-client';

export type Taxon = ApiSchemas['Taxon'];

export interface TaxonNode {
  taxon: Taxon;
  children: TaxonNode[];
}

/** Nests the flat API list by `parentId`; siblings keep the API order. A taxon with an unknown parent becomes a root. */
export function nestTaxons(flat: readonly Taxon[]): TaxonNode[] {
  const nodes = new Map<string, TaxonNode>(
    flat.map((taxon) => [taxon.id, { taxon, children: [] }]),
  );
  const roots: TaxonNode[] = [];
  for (const taxon of flat) {
    const node = nodes.get(taxon.id)!;
    const parent = taxon.parentId ? nodes.get(taxon.parentId) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  return roots;
}

/** The taxon and all its descendants, found by `path` prefix. Empty when the id is unknown. */
export function subtreeIds(
  taxons: readonly Pick<Taxon, 'id' | 'path'>[],
  id: string,
): string[] {
  const root = taxons.find((taxon) => taxon.id === id);
  if (!root) return [];
  return taxons
    .filter(
      ({ path }) => path === root.path || path.startsWith(`${root.path}.`),
    )
    .map((taxon) => taxon.id);
}
