import { BadRequestException } from '@nestjs/common';
import type { KitType } from './catalog.schema.js';

export const MAX_COMPONENTS = 50;

export interface ComponentInput {
  variantId: string;
  qty: number;
}

/**
 * Shape rules of a recipe (400): `none` has no components, a kit has 1 to 50,
 * each component variant at most once, and never the kit itself.
 */
export function assertValidComposition(
  kitVariantId: string,
  kitType: KitType,
  components: readonly ComponentInput[],
): void {
  if (kitType === 'none') {
    if (components.length) {
      throw new BadRequestException(
        'An ordinary item (kit type none) has no components',
      );
    }
    return;
  }
  if (!components.length) {
    throw new BadRequestException('A kit needs at least one component');
  }
  if (components.length > MAX_COMPONENTS) {
    throw new BadRequestException(
      `A kit has at most ${MAX_COMPONENTS} components`,
    );
  }
  const ids = components.map((c) => c.variantId);
  if (new Set(ids).size !== ids.length) {
    throw new BadRequestException('Duplicate component variants');
  }
  if (ids.includes(kitVariantId)) {
    throw new BadRequestException('A kit cannot be its own component');
  }
}
