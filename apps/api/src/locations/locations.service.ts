import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { ContentLocales } from '../i18n/content-locales.js';
import {
  localizedColumn,
  readTranslations,
  type TranslationTable,
  type Translations,
  translationJoin,
  type TranslationsPatch,
  writeTranslations,
} from '../i18n/content-translations.js';
import type { OpeningHours } from './locations.contract.js';
import {
  type Location,
  type LocationKind,
  type LocationStatus,
  locationHours,
  locations,
  locationTranslations,
} from './locations.schema.js';

/** Where translated names and addresses live (PLT-16). */
export const LOCATION_TRANSLATIONS: TranslationTable<'name' | 'address'> = {
  table: locationTranslations,
  owner: 'locationId',
  fields: ['name', 'address'],
};

/**
 * A location with its weekly hours (`HH:MM`, network time zone) and its
 * stored translations by locale.
 */
export type LocationWithHours = Location & {
  hours: OpeningHours[];
  translations: Translations<'name' | 'address'>;
};

/** A store as the public storefront shows it. */
export interface StorefrontStore {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  phone: string | null;
  hours: { weekday: number; opensAt: string; closesAt: string }[];
}

export interface NewLocation {
  name: string;
  kind: LocationKind;
  address: string;
  latitude?: number;
  longitude?: number;
  phone?: string;
  pickupHoldHours?: number;
  hours: OpeningHours[];
}

export interface LocationChanges {
  name?: string;
  kind?: LocationKind;
  status?: LocationStatus;
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
  phone?: string | null;
  pickupHoldHours?: number;
  /** Replaces the whole week. */
  hours?: OpeningHours[];
  translations?: TranslationsPatch<'name' | 'address'>;
}

/**
 * The directory of stores and warehouses. The only code that reads or writes
 * `locations` and `location_hours`; other modules call this service.
 */
@Injectable()
export class LocationsService {
  private readonly logger = new Logger(LocationsService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly contentLocales: ContentLocales,
  ) {}

  async list(options: {
    includeArchived: boolean;
  }): Promise<LocationWithHours[]> {
    const rows = await this.db
      .select()
      .from(locations)
      .where(
        options.includeArchived ? undefined : eq(locations.status, 'active'),
      )
      .orderBy(asc(locations.kind), asc(locations.name));
    return this.withHours(rows);
  }

  /**
   * Active stores for the public storefront, by name: name and address in
   * the requested locale (per-field fallback), weekly hours by weekday.
   */
  async storefrontStores(localeTag?: string): Promise<StorefrontStore[]> {
    const locale = this.contentLocales.resolve(localeTag);
    const rows = await this.db
      .select({
        id: locations.id,
        name: localizedColumn<string>(
          locationTranslations.name,
          locations.name,
        ),
        address: localizedColumn<string>(
          locationTranslations.address,
          locations.address,
        ),
        latitude: locations.latitude,
        longitude: locations.longitude,
        phone: locations.phone,
      })
      .from(locations)
      .leftJoin(
        locationTranslations,
        translationJoin(LOCATION_TRANSLATIONS, locations.id, locale),
      )
      .where(and(eq(locations.kind, 'store'), eq(locations.status, 'active')))
      .orderBy(asc(locations.name), asc(locations.id));
    if (!rows.length) return [];
    const hours = await this.db
      .select()
      .from(locationHours)
      .where(
        inArray(
          locationHours.locationId,
          rows.map((r) => r.id),
        ),
      )
      .orderBy(asc(locationHours.weekday), asc(locationHours.opensAt));
    return rows.flatMap((row) =>
      row.latitude === null || row.longitude === null
        ? []
        : [
            {
              ...row,
              latitude: row.latitude,
              longitude: row.longitude,
              hours: hours
                .filter((h) => h.locationId === row.id)
                .map((h) => ({
                  weekday: h.weekday,
                  opensAt: h.opensAt.slice(0, 5),
                  closesAt: h.closesAt.slice(0, 5),
                })),
            },
          ],
    );
  }

  /**
   * Name, address and phone of a location in the requested locale (per-field
   * fallback), read on the caller's transaction (order notifications).
   * `404` for an unknown id.
   */
  async storeContact(
    tx: Transaction,
    id: string,
    localeTag?: string | null,
  ): Promise<{ name: string; address: string; phone: string | null }> {
    const locale = this.contentLocales.resolve(localeTag ?? undefined);
    const [row] = await tx
      .select({
        name: localizedColumn<string>(
          locationTranslations.name,
          locations.name,
        ),
        address: localizedColumn<string>(
          locationTranslations.address,
          locations.address,
        ),
        phone: locations.phone,
      })
      .from(locations)
      .leftJoin(
        locationTranslations,
        translationJoin(LOCATION_TRANSLATIONS, locations.id, locale),
      )
      .where(eq(locations.id, id));
    if (!row) throw new NotFoundException('Location not found');
    return row;
  }

  /**
   * Ids of the active stores (`kind = store`, `status = active`), or only
   * `onlyId` when given; `404` when that one is not an active store.
   */
  async activeStoreIds(onlyId?: string): Promise<string[]> {
    const rows = await this.db
      .select({ id: locations.id })
      .from(locations)
      .where(
        and(
          eq(locations.kind, 'store'),
          eq(locations.status, 'active'),
          onlyId ? eq(locations.id, onlyId) : undefined,
        ),
      );
    if (onlyId && !rows.length) throw new NotFoundException('Store not found');
    return rows.map((r) => r.id);
  }

  /** Id and name of every active store (`kind = store`, `status = active`). */
  async activeStoreNames(): Promise<{ id: string; name: string }[]> {
    return this.db
      .select({ id: locations.id, name: locations.name })
      .from(locations)
      .where(and(eq(locations.kind, 'store'), eq(locations.status, 'active')))
      .orderBy(locations.name);
  }

  /** The ids among `ids` that are locations (any kind or status). */
  async existingIds(ids: readonly string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await this.db
      .select({ id: locations.id })
      .from(locations)
      .where(inArray(locations.id, [...ids]));
    return new Set(rows.map((r) => r.id));
  }

  /** Whether the location is an active store; reads in `db` when given. */
  async isActiveStore(
    id: string,
    db: Database | Transaction = this.db,
  ): Promise<boolean> {
    const rows = await db
      .select({ id: locations.id })
      .from(locations)
      .where(
        and(
          eq(locations.id, id),
          eq(locations.kind, 'store'),
          eq(locations.status, 'active'),
        ),
      );
    return rows.length > 0;
  }

  /**
   * Kind and coordinates of a location, for the delivery radius (FUL-02);
   * `null` for an unknown id. Reads in `db` when given.
   */
  async geo(
    id: string,
    db: Database | Transaction = this.db,
  ): Promise<{
    kind: LocationKind;
    point: { latitude: number; longitude: number } | null;
  } | null> {
    const [row] = await db
      .select({
        kind: locations.kind,
        latitude: locations.latitude,
        longitude: locations.longitude,
      })
      .from(locations)
      .where(eq(locations.id, id));
    if (!row) return null;
    return {
      kind: row.kind,
      point:
        row.latitude === null || row.longitude === null
          ? null
          : { latitude: row.latitude, longitude: row.longitude },
    };
  }

  /**
   * Hours a ready pickup order of this location waits before it expires
   * (ORD-03); `404` for an unknown id. Reads in `db` when given.
   */
  async pickupHoldHours(
    id: string,
    db: Database | Transaction = this.db,
  ): Promise<number> {
    const [row] = await db
      .select({ hours: locations.pickupHoldHours })
      .from(locations)
      .where(eq(locations.id, id));
    if (!row) throw new NotFoundException('Location not found');
    return row.hours;
  }

  async get(id: string): Promise<LocationWithHours> {
    const [row] = await this.db
      .select()
      .from(locations)
      .where(eq(locations.id, id));
    if (!row) throw new NotFoundException('Location not found');
    const [location] = await this.withHours([row]);
    return location;
  }

  async create(input: NewLocation): Promise<LocationWithHours> {
    assertCoordinates(input.kind, input.latitude, input.longitude);
    await this.assertNameFree(input.name);
    const created = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(locations)
        .values({
          name: input.name,
          kind: input.kind,
          address: input.address,
          latitude: input.latitude,
          longitude: input.longitude,
          phone: input.phone,
          pickupHoldHours: input.pickupHoldHours,
        })
        .returning();
      await insertHours(tx, row.id, input.hours);
      return row;
    });
    this.logger.log(`Location ${created.id} (${created.kind}) created`);
    return this.get(created.id);
  }

  async update(
    id: string,
    changes: LocationChanges,
  ): Promise<LocationWithHours> {
    const { hours, translations: patch, ...fields } = changes;
    // Validated first: an unsupported locale changes nothing.
    const translationChanges = this.contentLocales.changes(
      patch,
      LOCATION_TRANSLATIONS.fields,
    );
    const current = await this.get(id);
    assertCoordinates(
      changes.kind ?? current.kind,
      changes.latitude === undefined ? current.latitude : changes.latitude,
      changes.longitude === undefined ? current.longitude : changes.longitude,
    );
    if (changes.name) await this.assertNameFree(changes.name, id);

    await this.db.transaction(async (tx) => {
      await tx
        .update(locations)
        .set({ ...fields, updatedAt: new Date() })
        .where(eq(locations.id, id));
      if (hours) {
        await tx.delete(locationHours).where(eq(locationHours.locationId, id));
        await insertHours(tx, id, hours);
      }
      await writeTranslations(
        tx,
        LOCATION_TRANSLATIONS,
        id,
        translationChanges,
      );
    });
    this.logger.log(
      `Location ${id} changed: ${Object.keys(changes).join(', ')}`,
    );
    return this.get(id);
  }

  /**
   * For other modules binding something to locations (staff, stock): every
   * id must be an existing, active location, otherwise `400`.
   */
  async assertActive(
    ids: readonly string[],
    db: Database | Transaction = this.db,
  ): Promise<void> {
    const unique = [...new Set(ids)];
    if (!unique.length) return;
    const rows = await db
      .select({ id: locations.id })
      .from(locations)
      .where(
        and(inArray(locations.id, unique), eq(locations.status, 'active')),
      );
    const found = new Set(rows.map((r) => r.id));
    const missing = unique.filter((id) => !found.has(id));
    if (missing.length) {
      throw new BadRequestException(
        `Unknown or archived locations: ${missing.join(', ')}`,
      );
    }
  }

  private async assertNameFree(name: string, exceptId?: string): Promise<void> {
    const [taken] = await this.db
      .select({ id: locations.id })
      .from(locations)
      .where(
        and(
          eq(sql`lower(${locations.name})`, name.toLowerCase()),
          exceptId ? ne(locations.id, exceptId) : undefined,
        ),
      );
    if (taken) {
      throw new ConflictException('A location with this name already exists');
    }
  }

  private async withHours(rows: Location[]): Promise<LocationWithHours[]> {
    if (!rows.length) return [];
    const hours = await this.db
      .select()
      .from(locationHours)
      .where(
        inArray(
          locationHours.locationId,
          rows.map((r) => r.id),
        ),
      )
      .orderBy(asc(locationHours.weekday));
    const translations = await readTranslations(
      this.db,
      LOCATION_TRANSLATIONS,
      rows.map((r) => r.id),
    );
    return rows.map((row) => ({
      ...row,
      translations: translations.get(row.id) ?? {},
      hours: hours
        .filter((h) => h.locationId === row.id)
        .map((h) => ({
          weekday: h.weekday,
          opens: h.opensAt.slice(0, 5),
          closes: h.closesAt.slice(0, 5),
        })),
    }));
  }
}

async function insertHours(
  tx: Transaction,
  locationId: string,
  hours: OpeningHours[],
): Promise<void> {
  if (!hours.length) return;
  await tx.insert(locationHours).values(
    hours.map((h) => ({
      locationId,
      weekday: h.weekday,
      opensAt: h.opens,
      closesAt: h.closes,
    })),
  );
}

/** Coordinates come in pairs; a store must have them (map, delivery radius). */
function assertCoordinates(
  kind: LocationKind,
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): void {
  const hasLat = latitude !== null && latitude !== undefined;
  const hasLng = longitude !== null && longitude !== undefined;
  if (hasLat !== hasLng) {
    throw new BadRequestException(
      'latitude and longitude must be given together',
    );
  }
  if (kind === 'store' && !hasLat) {
    throw new BadRequestException('A store needs latitude and longitude');
  }
}
