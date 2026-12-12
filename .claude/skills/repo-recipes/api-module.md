# Recipe: table, endpoint, module, permission, config variable

Reference module: `apps/api/src/procurement/` — suppliers are the plain CRUD (`procurement.schema.ts`, `procurement.contract.ts`, `suppliers.service.ts`, `suppliers.controller.ts`, `procurement.module.ts`); goods receipts are the document with a draft → post → cancel lifecycle (`goods-receipts.*`).

## 1. Table — `src/<module>/<module>.schema.ts`

```ts
import { sql } from 'drizzle-orm';
import {
  pgEnum,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';

export const supplierStatus = pgEnum('supplier_status', ['active', 'archived']);

/** What a row is and who owns it; why it is never deleted, if so. */
export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    name: varchar('name', { length: 200 }).notNull(),
    status: supplierStatus('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex('suppliers_name_unique').on(sql`lower(${t.name})`)],
);
export type Supplier = typeof suppliers.$inferSelect;
```

- Money: `bigint('amount', { mode: 'bigint' })`, default `.default(sql\`0\`)`(drizzle-kit cannot serialise`0n`). Time: `timestamp(..., { withTimezone: true })`.
- Location-owned rows carry `locationId` (FK to `locations`); variant-level stock rows carry `variantId`.
- A foreign key into another module's table is the only allowed import of that module's schema.
- Every list you page through needs an index that matches its `where` + `order by id desc`.
- Re-export from `src/database/schema.ts`: `export * from '../<module>/<module>.schema.js';`
- Migration: `pnpm --filter @flower/api db:generate --name <what>` then `pnpm db:migrate`. Never edit a migration that is on `main`.

## 2. Contract — `src/<module>/<module>.contract.ts`

```ts
import { z } from 'zod';
import { pageSchema, paginationQuery } from '../openapi/pagination.contract.js';
import { moneyAmount, moneyInput } from '../openapi/money.contract.js';

export const supplierSchema = z
  .object({ id: z.uuid(), name: z.string(), createdAt: z.iso.datetime() })
  .meta({ id: 'Supplier' });
export const supplierPageSchema = pageSchema(supplierSchema, 'SupplierPage');
export const listSuppliersQuerySchema = z.object({
  ...paginationQuery,
  q: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .meta({ description: 'Search in names' }),
  includeArchived: z
    .enum(['true', 'false'])
    .optional()
    .meta({ description: 'Also archived (default false)' }),
});
export const createSupplierRequestSchema = z
  .object({ name: z.string().trim().min(1).max(200) })
  .meta({ id: 'CreateSupplierRequest' });
export const updateSupplierRequestSchema = createSupplierRequestSchema
  .partial()
  .refine((b) => Object.keys(b).length > 0, 'Nothing to change')
  .meta({ id: 'UpdateSupplierRequest' });
export type SupplierDto = z.infer<typeof supplierSchema>;
```

- Every object schema in a response or body gets `.meta({ id })`. Booleans in a query are `z.enum(['true','false'])`.
- Money out: `moneyAmount` (string of minor units) via `toMoney(bigint)`; money in: `moneyInput`, then `BigInt(value)`.
- Contact fields: `emailSchema`, `phoneSchema` from `../openapi/contact.contract.js`.

## 3. Service — `src/<module>/<name>.service.ts`

```ts
@Injectable()
export class SuppliersService {
  private readonly logger = new Logger(SuppliersService.name);
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(q: { limit: number; cursor?: string }) {
    const rows = await this.db
      .select()
      .from(suppliers)
      .where(q.cursor ? lt(suppliers.id, q.cursor) : undefined)
      .orderBy(desc(suppliers.id))
      .limit(q.limit + 1);
    return toPage(rows, q.limit); // from ../openapi/pagination.contract.js
  }
}
```

- `DATABASE`, `Database`, `Transaction` from `../database/database.module.js`.
- Unique violation → 409: catch, check `(error.cause?.code ?? error.code) === '23505'`, throw `ConflictException` (see `conflictOnDuplicate` in `suppliers.service.ts`). A readable pre-check is fine, the index is the guarantee.
- A `%`/`_` in a search term is literal: escape it (`likePattern` in `suppliers.service.ts`).
- Other modules get data through this service's public methods, never through your tables. Methods other modules call inside their transaction take `db: Database | Transaction = this.db`.
- Logs: ids only, never names, phones, e-mails, tokens.
- A module that stores money in the network currency registers a check in `onModuleInit`: `this.moneySources.register('<module>', async () => …rows exist…)` (`MoneySourceRegistry` from `../settings/money-source.registry.js`).

## 4. Controller — `src/<module>/<name>.controller.ts`

```ts
const error = (status: HttpStatus, description?: string) => ({ status, description, standardSchema: apiErrorSchema }) as const;

@ApiTags('suppliers')
@ApiBearerAuth()
@Controller('suppliers')
export class SuppliersController {
  @Get()
  @RequirePermission('procurement:read')
  @ApiOperation({ summary: 'Suppliers, newest first', description: 'Cursor page; `q` searches names.' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: supplierPageSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiQuery({ name: 'limit', required: false, type: Number, description: `Page size, 1–${MAX_PAGE_SIZE} (default 50)` })
  @ApiQuery({ name: 'cursor', required: false, type: String, format: 'uuid', description: '`nextCursor` of the previous page' })
  async list(@Query({ schema: listSuppliersQuerySchema }) query: ListSuppliersQuery): Promise<SupplierPageDto> { … }

  @Post()
  @RequirePermission('procurement:manage')
  @ApiResponse({ status: HttpStatus.CREATED, standardSchema: supplierSchema })
  @ApiResponse(error(HttpStatus.CONFLICT, 'Name already taken'))
  async create(@Body({ schema: createSupplierRequestSchema }) body: CreateSupplierRequest) { … }
}
```

- Decorators: `RequirePermission`, `Public`, `CurrentUser` from `../identity/auth.decorators.js`; `assertLocationAccess(user, locationId)` from `../identity/location-scope.js`; `apiErrorSchema` from `../openapi/errors.contract.js`.
- An `@ApiResponse(error(...))` for every status the code throws. Map the row to a DTO in a `toDto` function (dates `.toISOString()`, money `toMoney`).

## 5. Module wiring

- `src/<module>/<module>.module.ts`: `imports` the modules whose services you call, `exports` the services others call.
- Register in `src/app.module.ts` **next to related modules**: the position orders `openapi.json` paths, and a module added at the end reorders the whole file (STF-02).
- If the seed writes through the module, add it to `src/seed/seed.module.ts` imports too (the seed does not use `AppModule`).

## 6. Permission, config variable

- Permission: rule 3 of `SKILL.md` (permissions.ts, permissions.spec.ts, roles.md). Admin menu items name the permission (`apps/admin/src/navigation.ts`).
- Config variable: zod schema in `src/config/env.schema.ts`, `turbo.json` `passThroughEnv`, a row in `docs/modules/platform/configuration.md`; read it with `AppConfigService.get(key, { infer: true })`.

## 7. After the code

`pnpm api:generate` (commit both generated files), checks from `SKILL.md`, then the docs duty of `CLAUDE.md` (reference doc, index, journal when a non-obvious problem was solved, seed + `db:verify` when data was added).
