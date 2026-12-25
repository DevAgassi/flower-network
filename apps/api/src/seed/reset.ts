import { sql } from 'drizzle-orm';
import {
  JOBS_CONNECTION_NAME,
  type Database,
} from '../database/database.module.js';

/** Staff created by the seed use this email domain; reset deletes only them. */
export const SEED_STAFF_DOMAIN = 'seed.flower.test';

/**
 * Tables that survive a reset: staff accounts (the owner keeps logging in) and
 * the network settings (one row, inserted by the migration).
 */
const KEPT_TABLES = ['users', 'settings'];

/** Business tables: every base table of the `public` schema except `users`. */
export async function businessTables(db: Database): Promise<string[]> {
  const result = await db.execute<{ table_name: string }>(sql`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
      and table_name not in (${sql.join(
        KEPT_TABLES.map((t) => sql`${t}`),
        sql`, `,
      )})
    order by table_name
  `);
  return result.rows.map((r) => r.table_name);
}

/** Business tables holding at least one row, for the "database is not empty" refusal. */
export async function nonEmptyTables(db: Database): Promise<string[]> {
  const found: string[] = [];
  for (const table of await businessTables(db)) {
    const result = await db.execute(
      sql`select 1 from ${sql.identifier(table)} limit 1`,
    );
    if (result.rows.length) found.push(table);
  }
  const staff = await db.execute(
    sql`select 1 from users where email like ${`%@${SEED_STAFF_DOMAIN}`} limit 1`,
  );
  if (staff.rows.length) found.push(`users (@${SEED_STAFF_DOMAIN})`);
  return found;
}

/** Whether a process with scheduled jobs is connected to this database now. */
export async function areJobsRunning(db: Database): Promise<boolean> {
  const result = await db.execute(sql`
    select 1 from pg_stat_activity
    where datname = current_database()
      and application_name = ${JOBS_CONNECTION_NAME}
    limit 1
  `);
  return result.rows.length > 0;
}

/**
 * Object keys of the product, taxon and content page photos about to be removed by a reset. The
 * rows go with the truncate, so the objects must be deleted first (through
 * `ObjectStorage.deleteMany`) or they stay in the bucket forever.
 */
export async function mediaStorageKeys(db: Database): Promise<string[]> {
  const result = await db.execute<{ storage_key: string }>(
    sql`
      select storage_key from product_media
      union all
      select storage_key from taxon_photos
      union all
      select storage_key from content_media
    `,
  );
  return result.rows.map((r) => r.storage_key);
}

/**
 * Empties every business table and deletes seeded staff, in one transaction.
 * New modules' tables are included automatically (the list comes from the
 * catalog), and document numbers restart from 1.
 *
 * No `CASCADE`: all referencing tables are in the same `TRUNCATE`, and should
 * `users` ever reference a business table, PostgreSQL refuses instead of
 * silently emptying the staff table. The Drizzle (`drizzle`) and outbox
 * (`nest_outbox`) schemas are not touched; sessions of deleted staff stay in
 * Redis and fail authentication.
 */
export async function resetBusinessData(db: Database): Promise<void> {
  const tables = await businessTables(db);
  await db.transaction(async (tx) => {
    if (tables.length) {
      await tx.execute(
        sql`truncate table ${sql.join(
          tables.map((t) => sql.identifier(t)),
          sql`, `,
        )} restart identity`,
      );
    }
    // settings.updated_by may point at a seeded user.
    await tx.execute(
      sql`update settings set updated_by = null where updated_by in (
        select id from users where email like ${`%@${SEED_STAFF_DOMAIN}`})`,
    );
    await tx.execute(
      sql`delete from users where email like ${`%@${SEED_STAFF_DOMAIN}`}`,
    );
  });
}
