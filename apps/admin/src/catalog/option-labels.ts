import type { OptionType } from '#/server/option-types.functions';

/**
 * "60 cm / Red": the names of the variant's option values, one per option type,
 * in the order of the given types. A type the variant has no value for is skipped;
 * a variant with no values (the master) gives an empty string.
 */
export function variantOptionLabel(
  optionValueIds: readonly string[],
  optionTypes: readonly OptionType[],
): string {
  return optionTypes
    .flatMap(
      (type) => type.values.find((v) => optionValueIds.includes(v.id)) ?? [],
    )
    .map((value) => value.name)
    .join(' / ');
}
