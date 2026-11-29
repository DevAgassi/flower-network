import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, ilike, lt, ne, or, sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../database/database.module.js';
import { toPage } from '../openapi/pagination.contract.js';
import {
  type Supplier,
  type SupplierStatus,
  suppliers,
} from './procurement.schema.js';

export interface NewSupplier {
  name: string;
  taxId?: string;
  contactName?: string;
  phone?: string;
  email?: string;
  address?: string;
  note?: string;
}

export interface SupplierChanges {
  name?: string;
  status?: SupplierStatus;
  taxId?: string | null;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  note?: string | null;
}

/** `%` and `_` in a search term are literal characters, not wildcards. */
function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * The pre-checks give a readable message; the unique indexes are the real
 * guarantee when two requests race — their violation is a 409 as well.
 */
function conflictOnDuplicate(error: unknown): never {
  const { code, cause } = error as { code?: string; cause?: { code?: string } };
  if ((cause?.code ?? code) === '23505') {
    throw new ConflictException('Supplier name or tax id is already used');
  }
  throw error;
}

/**
 * The directory of suppliers. The only code that reads or writes `suppliers`;
 * other modules call this service. Contact data is personal: logs carry ids
 * only.
 */
@Injectable()
export class SuppliersService {
  private readonly logger = new Logger(SuppliersService.name);

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(query: {
    limit: number;
    cursor?: string;
    q?: string;
    includeArchived: boolean;
  }): Promise<{ items: Supplier[]; nextCursor: string | null }> {
    const search = query.q ? likePattern(query.q) : undefined;
    const rows = await this.db
      .select()
      .from(suppliers)
      .where(
        and(
          query.includeArchived ? undefined : eq(suppliers.status, 'active'),
          query.cursor ? lt(suppliers.id, query.cursor) : undefined,
          search
            ? or(ilike(suppliers.name, search), ilike(suppliers.taxId, search))
            : undefined,
        ),
      )
      .orderBy(desc(suppliers.id))
      .limit(query.limit + 1);
    return toPage(rows, query.limit);
  }

  async get(id: string): Promise<Supplier> {
    const [row] = await this.db
      .select()
      .from(suppliers)
      .where(eq(suppliers.id, id));
    if (!row) throw new NotFoundException('Supplier not found');
    return row;
  }

  async create(input: NewSupplier): Promise<Supplier> {
    await this.assertFree(input.name, input.taxId);
    try {
      const [row] = await this.db.insert(suppliers).values(input).returning();
      this.logger.log(`Supplier ${row.id} created`);
      return row;
    } catch (error) {
      return conflictOnDuplicate(error);
    }
  }

  async update(id: string, changes: SupplierChanges): Promise<Supplier> {
    await this.get(id);
    await this.assertFree(changes.name, changes.taxId ?? undefined, id);
    try {
      const [row] = await this.db
        .update(suppliers)
        .set(changes)
        .where(eq(suppliers.id, id))
        .returning();
      this.logger.log(
        `Supplier ${id} changed: ${Object.keys(changes).join(', ')}`,
      );
      return row;
    } catch (error) {
      return conflictOnDuplicate(error);
    }
  }

  private async assertFree(
    name: string | undefined,
    taxId: string | undefined,
    exceptId?: string,
  ): Promise<void> {
    const except = exceptId ? ne(suppliers.id, exceptId) : undefined;
    if (name) {
      const [taken] = await this.db
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(
          and(eq(sql`lower(${suppliers.name})`, sql`lower(${name})`), except),
        );
      if (taken) {
        throw new ConflictException('A supplier with this name already exists');
      }
    }
    if (taxId) {
      const [taken] = await this.db
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(and(eq(suppliers.taxId, taxId), except));
      if (taken) {
        throw new ConflictException(
          'A supplier with this tax id already exists',
        );
      }
    }
  }
}
