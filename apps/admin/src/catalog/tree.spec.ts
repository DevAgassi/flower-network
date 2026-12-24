import { describe, expect, it } from 'vitest';
import { nestTaxons, subtreeIds, type Taxon } from './tree';

function taxon(id: string, parentId: string | null, path: string): Taxon {
  return {
    id,
    taxonomyId: 'tx',
    parentId,
    name: id,
    slug: path.split('.').pop()!,
    path,
    depth: path.split('.').length,
    position: 0,
    description: null,
    photo: null,
    translations: {},
  };
}

const flat = [
  taxon('flowers', null, 'flowers'),
  taxon('roses', 'flowers', 'flowers.roses'),
  taxon('ecuador', 'roses', 'flowers.roses.ecuador'),
  taxon('lilies', 'flowers', 'flowers.lilies'),
  taxon('rose', null, 'rose'),
  taxon('gifts', null, 'gifts'),
];

describe('nestTaxons', () => {
  it('nests by parentId and keeps the order', () => {
    const tree = nestTaxons(flat);
    expect(tree.map((node) => node.taxon.id)).toEqual([
      'flowers',
      'rose',
      'gifts',
    ]);
    expect(tree[0].children.map((node) => node.taxon.id)).toEqual([
      'roses',
      'lilies',
    ]);
    expect(tree[0].children[0].children[0].taxon.id).toBe('ecuador');
  });

  it('makes a taxon with an unknown parent a root', () => {
    expect(
      nestTaxons([taxon('x', 'missing', 'x')]).map((node) => node.taxon.id),
    ).toEqual(['x']);
  });

  it('handles an empty list', () => {
    expect(nestTaxons([])).toEqual([]);
  });
});

describe('subtreeIds', () => {
  it('returns the taxon and its descendants', () => {
    expect(subtreeIds(flat, 'roses').sort()).toEqual(['ecuador', 'roses']);
    expect(subtreeIds(flat, 'flowers').sort()).toEqual([
      'ecuador',
      'flowers',
      'lilies',
      'roses',
    ]);
  });

  it('does not take a sibling whose path only starts with the same letters', () => {
    expect(subtreeIds(flat, 'rose')).toEqual(['rose']);
  });

  it('returns only the taxon for a leaf and nothing for an unknown id', () => {
    expect(subtreeIds(flat, 'ecuador')).toEqual(['ecuador']);
    expect(subtreeIds(flat, 'nope')).toEqual([]);
  });
});
