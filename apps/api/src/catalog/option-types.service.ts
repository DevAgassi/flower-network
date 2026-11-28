import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { DATABASE, type Database } from '../database/database.module.js';
import {
  type OptionType,
  type OptionValue,
  optionTypes,
  optionValues,
  productOptionTypes,
  products,
  productVariants,
  variantOptionValues,
} from './catalog.schema.js';

/** An option type with its live values, as the API returns it. */
export type OptionTypeWithValues = OptionType & { values: OptionValue[] };

function conflictOnDuplicate(message: string) {
  return (error: unknown): never => {
    const { code, cause } = error as {
      code?: string;
      cause?: { code?: string };
    };
    if ((cause?.code ?? code) === '23505') throw new ConflictException(message);
    throw error;
  };
}

const TYPE_SLUG_TAKEN = 'This option type slug is already used';
const VALUE_SLUG_TAKEN = 'This slug is already used in the option type';

const liveType = isNull(optionTypes.deletedAt);
const liveValue = isNull(optionValues.deletedAt);

/**
 * Option types ("Length") and their values ("60 cm"). Which products use
 * them, and the combinations of variants, are handled by `CatalogService`
 * under the product row lock; deletes here lock only the option row.
 */
@Injectable()
export class OptionTypeService {
  private readonly logger = new Logger(OptionTypeService.name);

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(): Promise<OptionTypeWithValues[]> {
    const types = await this.db
      .select()
      .from(optionTypes)
      .where(liveType)
      .orderBy(asc(optionTypes.position), asc(optionTypes.id));
    if (!types.length) return [];
    const values = await this.db
      .select()
      .from(optionValues)
      .where(
        and(
          inArray(
            optionValues.optionTypeId,
            types.map((t) => t.id),
          ),
          liveValue,
        ),
      )
      .orderBy(asc(optionValues.position), asc(optionValues.id));
    return types.map((type) => ({
      ...type,
      values: values.filter((v) => v.optionTypeId === type.id),
    }));
  }

  async getType(id: string): Promise<OptionTypeWithValues> {
    const [type] = await this.db
      .select()
      .from(optionTypes)
      .where(and(eq(optionTypes.id, id), liveType));
    if (!type) throw new NotFoundException('Option type not found');
    const values = await this.db
      .select()
      .from(optionValues)
      .where(and(eq(optionValues.optionTypeId, id), liveValue))
      .orderBy(asc(optionValues.position), asc(optionValues.id));
    return { ...type, values };
  }

  async createType(input: {
    name: string;
    slug: string;
    position: number;
  }): Promise<OptionTypeWithValues> {
    await this.assertTypeSlugFree(input.slug);
    const [row] = await this.db
      .insert(optionTypes)
      .values(input)
      .returning()
      .catch(conflictOnDuplicate(TYPE_SLUG_TAKEN));
    this.logger.log(`Option type ${row.id} created`);
    return { ...row, values: [] };
  }

  async updateType(
    id: string,
    changes: { name?: string; slug?: string; position?: number },
  ): Promise<OptionTypeWithValues> {
    await this.getType(id);
    if (changes.slug) await this.assertTypeSlugFree(changes.slug, id);
    await this.db
      .update(optionTypes)
      .set(changes)
      .where(eq(optionTypes.id, id))
      .catch(conflictOnDuplicate(TYPE_SLUG_TAKEN));
    return this.getType(id);
  }

  /** Not allowed while a live product uses it; deletes its values too. */
  async removeType(id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [type] = await tx
        .select({ id: optionTypes.id })
        .from(optionTypes)
        .where(and(eq(optionTypes.id, id), liveType))
        .for('update');
      if (!type) throw new NotFoundException('Option type not found');
      const [used] = await tx
        .select({ productId: productOptionTypes.productId })
        .from(productOptionTypes)
        .innerJoin(products, eq(products.id, productOptionTypes.productId))
        .where(
          and(
            eq(productOptionTypes.optionTypeId, id),
            isNull(products.deletedAt),
          ),
        )
        .limit(1);
      if (used) {
        throw new ConflictException('This option type is used by products');
      }
      const now = new Date();
      await tx
        .update(optionValues)
        .set({ deletedAt: now })
        .where(and(eq(optionValues.optionTypeId, id), liveValue));
      await tx
        .update(optionTypes)
        .set({ deletedAt: now })
        .where(eq(optionTypes.id, id));
    });
    this.logger.log(`Option type ${id} deleted with its values`);
  }

  async createValue(
    optionTypeId: string,
    input: { name: string; slug: string; position: number },
  ): Promise<OptionValue> {
    const row = await this.db
      .transaction(async (tx) => {
        // A shared lock: the type cannot be deleted under the new value.
        const [type] = await tx
          .select({ id: optionTypes.id })
          .from(optionTypes)
          .where(and(eq(optionTypes.id, optionTypeId), liveType))
          .for('share');
        if (!type) throw new NotFoundException('Option type not found');
        await this.assertValueSlugFree(tx, optionTypeId, input.slug);
        const [created] = await tx
          .insert(optionValues)
          .values({ ...input, optionTypeId })
          .returning();
        return created;
      })
      .catch(conflictOnDuplicate(VALUE_SLUG_TAKEN));
    this.logger.log(`Option value ${row.id} created`);
    return row;
  }

  async updateValue(
    id: string,
    changes: { name?: string; slug?: string; position?: number },
  ): Promise<OptionValue> {
    const [current] = await this.db
      .select()
      .from(optionValues)
      .where(and(eq(optionValues.id, id), liveValue));
    if (!current) throw new NotFoundException('Option value not found');
    if (changes.slug) {
      await this.assertValueSlugFree(
        this.db,
        current.optionTypeId,
        changes.slug,
        id,
      );
    }
    const [row] = await this.db
      .update(optionValues)
      .set(changes)
      .where(eq(optionValues.id, id))
      .returning()
      .catch(conflictOnDuplicate(VALUE_SLUG_TAKEN));
    return row;
  }

  /** Not allowed while a live variant of a live product has it. */
  async removeValue(id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [value] = await tx
        .select({ id: optionValues.id })
        .from(optionValues)
        .where(and(eq(optionValues.id, id), liveValue))
        .for('update');
      if (!value) throw new NotFoundException('Option value not found');
      const [used] = await tx
        .select({ variantId: variantOptionValues.variantId })
        .from(variantOptionValues)
        .innerJoin(
          productVariants,
          eq(productVariants.id, variantOptionValues.variantId),
        )
        .innerJoin(products, eq(products.id, productVariants.productId))
        .where(
          and(
            eq(variantOptionValues.optionValueId, id),
            isNull(productVariants.deletedAt),
            isNull(products.deletedAt),
          ),
        )
        .limit(1);
      if (used) {
        throw new ConflictException('This value is used by variants');
      }
      await tx
        .update(optionValues)
        .set({ deletedAt: new Date() })
        .where(eq(optionValues.id, id));
    });
    this.logger.log(`Option value ${id} deleted`);
  }

  private async assertTypeSlugFree(
    slug: string,
    exceptId?: string,
  ): Promise<void> {
    const [taken] = await this.db
      .select({ id: optionTypes.id })
      .from(optionTypes)
      .where(
        and(
          eq(optionTypes.slug, slug),
          liveType,
          exceptId ? ne(optionTypes.id, exceptId) : undefined,
        ),
      );
    if (taken) throw new ConflictException(TYPE_SLUG_TAKEN);
  }

  private async assertValueSlugFree(
    executor: Pick<Database, 'select'>,
    optionTypeId: string,
    slug: string,
    exceptId?: string,
  ): Promise<void> {
    const [taken] = await executor
      .select({ id: optionValues.id })
      .from(optionValues)
      .where(
        and(
          eq(optionValues.optionTypeId, optionTypeId),
          eq(optionValues.slug, slug),
          liveValue,
          exceptId ? ne(optionValues.id, exceptId) : undefined,
        ),
      );
    if (taken) throw new ConflictException(VALUE_SLUG_TAKEN);
  }
}
