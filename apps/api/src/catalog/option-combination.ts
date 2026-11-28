import { BadRequestException } from '@nestjs/common';

/** An option value as loaded from the database: only what the rules need. */
export interface OptionValueRef {
  id: string;
  optionTypeId: string;
}

/** Order-independent identity of a set of option values. */
export function combinationKey(valueIds: string[]): string {
  return [...valueIds].sort().join(',');
}

/**
 * Checks that `found` (the live values loaded for `requestedIds`) is a valid
 * combination for a product that varies by `productTypeIds`: every id exists
 * and is given once, every value belongs to a type of the product, and there
 * is exactly one value per type. Throws 400 with a readable message.
 */
export function assertValidCombination(
  productTypeIds: string[],
  requestedIds: string[],
  found: OptionValueRef[],
): void {
  if (
    new Set(requestedIds).size !== requestedIds.length ||
    found.length !== requestedIds.length
  ) {
    throw new BadRequestException('Unknown option value');
  }
  const allowed = new Set(productTypeIds);
  if (found.some((v) => !allowed.has(v.optionTypeId))) {
    throw new BadRequestException(
      'Value of an option type the product does not use',
    );
  }
  const covered = new Set(found.map((v) => v.optionTypeId));
  if (covered.size !== found.length) {
    throw new BadRequestException('One value per option type');
  }
  if (covered.size !== allowed.size) {
    throw new BadRequestException(
      'A value is required for every option type of the product',
    );
  }
}

/**
 * The variants that would end up with the same set of values after the
 * option types in `removedTypeIds` are stripped: true when two variants
 * collide.
 */
export function collidesWithout(
  variants: { values: OptionValueRef[] }[],
  removedTypeIds: Set<string>,
): boolean {
  const keys = variants.map((v) =>
    combinationKey(
      v.values
        .filter((x) => !removedTypeIds.has(x.optionTypeId))
        .map((x) => x.id),
    ),
  );
  return new Set(keys).size !== keys.length;
}
