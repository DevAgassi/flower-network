import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import { DATABASE, type Database } from '../database/database.module.js';
import type { AuthenticatedUser } from '../identity/authenticated-user.js';
import { assertLocationAccess } from '../identity/location-scope.js';
import { UsersService } from '../identity/users.service.js';
import { toPage } from '../openapi/pagination.contract.js';
import { type FiscalDocument, fiscalDocuments } from './fiscal.schema.js';

const UNKNOWN_NAME = 'Unknown';

export interface FiscalDocumentView {
  document: FiscalDocument;
  /** Null for an online document: the system acted. */
  user: { id: string; name: string } | null;
}

export interface FiscalDocumentViewPage {
  items: FiscalDocumentView[];
  nextCursor: string | null;
}

/**
 * Staff reads of the fiscal documents (FSC-01, FSC-02), scoped to the user's
 * stores; the documents without a store (online shift open and close) are for
 * users of all stores.
 * The writes are `FiscalDocuments` (recording) and `FiscalRegistrar`
 * (registration).
 */
@Injectable()
export class FiscalDocumentsReader {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly users: UsersService,
  ) {}

  /**
   * Newest first. `403` for the filter of a store the user may not access;
   * without it the list covers the user's stores only.
   */
  async list(
    user: AuthenticatedUser,
    query: {
      limit: number;
      cursor?: string;
      locationId?: string;
      cashShiftId?: string;
      onlineShiftId?: string;
      register?: FiscalDocument['register'];
      orderId?: string;
      state?: FiscalDocument['state'];
      kind?: FiscalDocument['kind'];
    },
  ): Promise<FiscalDocumentViewPage> {
    if (query.locationId) assertLocationAccess(user, query.locationId);
    const scope = user.locations;
    if (scope !== 'all' && !scope.length) {
      return { items: [], nextCursor: null };
    }
    const rows = await this.db
      .select()
      .from(fiscalDocuments)
      .where(
        and(
          query.locationId
            ? eq(fiscalDocuments.locationId, query.locationId)
            : undefined,
          scope === 'all'
            ? undefined
            : inArray(fiscalDocuments.locationId, [...scope]),
          query.cashShiftId
            ? eq(fiscalDocuments.cashShiftId, query.cashShiftId)
            : undefined,
          query.onlineShiftId
            ? eq(fiscalDocuments.onlineShiftId, query.onlineShiftId)
            : undefined,
          query.register
            ? eq(fiscalDocuments.register, query.register)
            : undefined,
          query.orderId
            ? eq(fiscalDocuments.orderId, query.orderId)
            : undefined,
          query.state ? eq(fiscalDocuments.state, query.state) : undefined,
          query.kind ? eq(fiscalDocuments.kind, query.kind) : undefined,
          query.cursor ? lt(fiscalDocuments.id, query.cursor) : undefined,
        ),
      )
      .orderBy(desc(fiscalDocuments.id))
      .limit(query.limit + 1);
    const page = toPage(rows, query.limit);
    return {
      items: await this.views(page.items),
      nextCursor: page.nextCursor,
    };
  }

  /** `404` unknown, `403` another store. */
  async get(user: AuthenticatedUser, id: string): Promise<FiscalDocumentView> {
    const [row] = await this.db
      .select()
      .from(fiscalDocuments)
      .where(eq(fiscalDocuments.id, id));
    if (!row) throw new NotFoundException('Fiscal document not found');
    // An online shift document has no store: the whole network only.
    if (row.locationId === null) {
      if (user.locations !== 'all') {
        throw new ForbiddenException('No access to this document');
      }
    } else {
      assertLocationAccess(user, row.locationId);
    }
    return (await this.views([row]))[0];
  }

  private async views(rows: FiscalDocument[]): Promise<FiscalDocumentView[]> {
    if (!rows.length) return [];
    const names = await this.users.namesByIds([
      ...new Set(rows.map((r) => r.userId).filter((id) => id !== null)),
    ]);
    return rows.map((document) => ({
      document,
      user: document.userId
        ? {
            id: document.userId,
            name: names.get(document.userId) ?? UNKNOWN_NAME,
          }
        : null,
    }));
  }
}
