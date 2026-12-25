// Uses the real PostgreSQL and Redis: run `pnpm infra:up`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { inArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import {
  type Permission,
  permissionsOf,
  STAFF_ROLES,
} from '../src/identity/permissions.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
type Method = (typeof METHODS)[number];

interface Operation {
  security?: unknown[];
  parameters?: { name: string; in: string }[];
  'x-required-permission'?: Permission;
}

interface Route {
  /** `get /orders/{number}`. */
  name: string;
  method: Method;
  path: string;
  permission?: Permission;
  /** Where the route takes the location it works on, if it names one. */
  locationIn?: string;
}

/**
 * Every route of the API that is not public, from the contract. A unit test
 * keeps `openapi.json` equal to the controllers, so a new route is here too.
 */
const ROUTES: Route[] = Object.entries(
  (
    JSON.parse(
      readFileSync(join(import.meta.dirname, '../openapi.json'), 'utf8'),
    ) as { paths: Record<string, Partial<Record<Method, Operation>>> }
  ).paths,
).flatMap(([path, operations]) =>
  METHODS.flatMap((method) => {
    const operation = operations[method];
    if (!operation?.security?.length) return [];
    return {
      name: `${method} ${path}`,
      method,
      path,
      permission: operation['x-required-permission'],
      locationIn: operation.parameters?.find((p) => p.name === 'locationId')
        ?.in,
    };
  }),
);

/**
 * Routes any signed-in staff member may call, couriers too. A deliberate
 * review gate: add a route only when nothing in its answer needs a role.
 */
const SESSION_ONLY = [
  'get /auth/me',
  'get /locations',
  'get /locations/{id}',
  'get /locations/{id}/delivery-schedule',
  'get /locations/{id}/delivery-slots',
  'get /locations/{id}/delivery-zones',
  'get /option-types',
  'get /products',
  'get /products/{id}',
  'get /taxonomies',
  'get /taxonomies/{id}/taxons',
  'patch /auth/me',
  'post /auth/logout',
  'post /auth/me/password',
];

describe('Access to every route (e2e)', () => {
  let app: INestApplication<App>;
  const userIds: string[] = [];
  const tokens = {} as Record<StaffRole, string>;

  /** Calls a route with made-up ids: the access check comes before anything else. */
  const call = (route: Route, token?: string) => {
    const path = route.path.replace(/\{\w+\}/g, () => randomUUID());
    const query =
      route.locationIn === 'query' ? `?locationId=${randomUUID()}` : '';
    const req = request(app.getHttpServer())[route.method](path + query);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  /** The routes that did not answer `status`, each with what it answered. */
  const notAnswering = async (
    status: number,
    routes: Route[],
    token?: string,
  ) => {
    const wrong: string[] = [];
    for (const route of routes) {
      const response = await call(route, token);
      if (response.status !== status) {
        wrong.push(`${route.name}: ${response.status}`);
      }
    }
    return wrong;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    for (const role of STAFF_ROLES) {
      const user = await app.get(UsersService).create({
        email: `e2e-access-${role}-${randomUUID()}@example.com`,
        name: `E2E ${role}`,
        password: randomUUID(),
        role,
      });
      userIds.push(user.id);
      tokens[role] = (await app.get(SessionStore).create(user.id)).token;
    }
  });

  afterAll(async () => {
    if (!app) return;
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    if (userIds.length) {
      await app
        .get<Database>(DATABASE)
        .delete(users)
        .where(inArray(users.id, userIds));
    }
    await app.close();
  });

  it('knows the routes of the API', () => {
    expect(ROUTES.length).toBeGreaterThan(100);
  });

  it('answers 401 without a session', async () => {
    expect(await notAnswering(401, ROUTES)).toEqual([]);
  });

  it('needs a permission for everything but a known list of routes', () => {
    const open = ROUTES.filter((r) => !r.permission).map((r) => r.name);
    expect(open.sort()).toEqual([...SESSION_ONLY].sort());
  });

  it.each(STAFF_ROLES)(
    'answers 403 to the role %s without the permission',
    async (role) => {
      const allowed = permissionsOf(role);
      const forbidden = ROUTES.filter(
        (r) => r.permission && !allowed.includes(r.permission),
      );
      expect(await notAnswering(403, forbidden, tokens[role])).toEqual([]);
    },
  );

  it('answers 403 to a florist who reads another location', async () => {
    const allowed = permissionsOf('florist');
    const reads = ROUTES.filter(
      (r) =>
        r.method === 'get' &&
        r.locationIn &&
        r.permission &&
        allowed.includes(r.permission),
    );
    expect(reads.length).toBeGreaterThan(10);
    expect(await notAnswering(403, reads, tokens.florist)).toEqual([]);
  });
});
