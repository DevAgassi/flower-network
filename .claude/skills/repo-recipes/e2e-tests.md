# Recipe: e2e and unit tests

Reference: `apps/api/test/suppliers.e2e-spec.ts` (plain CRUD), `apps/api/test/goods-receipts.e2e-spec.ts` (documents, races), helpers `apps/api/test/stock-helpers.ts` (`receiveStock`, `purgeStock`), `apps/api/test/payment-helpers.ts` (`withPayment`, `payOrder`), `apps/api/test/fake-redis.ts`.

## Skeleton

```ts
// Uses the real PostgreSQL and Redis: run `pnpm infra:up`.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { inArray, like } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';

describe('Suppliers (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  const userIds: string[] = [];
  const tokens = {} as Record<StaffRole, string>;
  const run = randomUUID().slice(0, 8);          // unique per run: parallel runs and leftovers never collide
  const name = (label: string) => `E2E supplier ${run} ${label}`;
  const as = (role: StaffRole) => ({
    get: (url: string) => request(app.getHttpServer()).get(url).set('Authorization', `Bearer ${tokens[role]}`),
    post: (url: string, body: object) =>
      request(app.getHttpServer()).post(url).set('Authorization', `Bearer ${tokens[role]}`).send(body),
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DATABASE);
    for (const role of ['owner', 'admin', 'florist', 'courier'] as const) {
      const user = await app.get(UsersService).create({
        email: `e2e-sup-${role}-${randomUUID()}@example.com`, name: `E2E ${role}`, password: randomUUID(), role,
      });
      userIds.push(user.id);
      tokens[role] = (await app.get(SessionStore).create(user.id)).token;
    }
  });

  afterAll(async () => {
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    // delete exactly this run's rows, children first (foreign-key order)
    await db.delete(suppliers).where(like(suppliers.name, `E2E supplier ${run}%`));
    await db.delete(users).where(inArray(users.id, userIds));
    await app.close();
  });

  it('refuses a florist without procurement:read', async () => { … });
});
```

## Rules

- One `it` per behaviour, named as a sentence. Cover every acceptance criterion, then 400 / 403 / 404 / 409 where the code has them.
- Never depend on other files' data or on test order. The specs of a run share one database (created for the run and dropped after it, `test/e2e-database.ts`; never the dev one): select and assert only this run's rows (by `run` tag or ids you created) — the outbox relay of one spec also delivers other specs' messages (NTF-02).
- Never write to a shared table without a filter on your own rows, not even in a transaction that rolls back: its locks deadlock with the cleanup of other files (#218). To test SQL that covers a whole table, create temporary tables with the same names (`create temp table orders on commit drop as select … from public.orders where …`): they hide the real ones.
- Stock for a test goes through the ledger: `receiveStock(...)`; clean with `purgeStock(...)` (deletes reservations first) before deleting locations.
- Orders that need payment: `withPayment(body)` and `payOrder(server, orderToken)`; delete `payment_events`, then `payments`, before orders.
- A test that fails before its restore step (e.g. it changes global zones and restores them at the end) cascades into later tests: restore in `afterEach`/`finally`, and fix the first failure first.
- Permission lists come from `permissionsOf(role)` (`../src/identity/permissions.js`), never a literal list.
- Spec that overrides an outbox handler's provider → add it to `ALONE` in `apps/api/vitest.config.e2e.ts`.
- Adding a field to an API response breaks admin spec fixtures typed from the client (`apps/admin/src/**/*.spec.ts`) and old `toEqual` expectations: run the root `pnpm typecheck` and the e2e of touched modules.

## Running

```bash
# from apps/api
pnpm exec vitest run --config ./vitest.config.e2e.ts test/suppliers.e2e-spec.ts   # one file
pnpm exec vitest run src/procurement/receipt-lines.spec.ts                         # one unit file
pnpm --filter @flower/api test:e2e                                                 # full suite, before a push
```

Unit tests: pure functions next to the code (`<name>.spec.ts`), `vi.fn()` for mocks, no database.
