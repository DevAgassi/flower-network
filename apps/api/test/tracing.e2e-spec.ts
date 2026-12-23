// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
//
// Import nothing of the application statically here: tracing patches libraries
// as they load, so it has to start before Nest, express and pg are imported.
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import type { StaffRole } from '../src/identity/identity.schema.js';

interface OtlpSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  scope: string;
}

interface OtlpBody {
  resourceSpans: Array<{
    scopeSpans: Array<{
      scope: { name: string };
      spans: Array<Omit<OtlpSpan, 'scope'>>;
    }>;
  }>;
}

const NEST_SCOPE = '@opentelemetry/instrumentation-nestjs-core';

describe('Tracing (e2e)', () => {
  const received: OtlpSpan[] = [];
  const statuses: Record<string, number> = {};
  let collector: Server;

  /** Names from the span up to the root of its trace. */
  function pathToRoot(span: OtlpSpan): string[] {
    const names = [span.name];
    let current: OtlpSpan | undefined = span;
    while (current?.parentSpanId) {
      const parentId: string = current.parentSpanId;
      current = received.find((s) => s.spanId === parentId);
      names.push(current?.name ?? 'missing parent');
    }
    return names;
  }

  beforeAll(async () => {
    collector = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = JSON.parse(
          Buffer.concat(chunks).toString('utf8'),
        ) as OtlpBody;
        for (const { scopeSpans } of body.resourceSpans)
          for (const { scope, spans } of scopeSpans)
            received.push(...spans.map((s) => ({ ...s, scope: scope.name })));
        res.setHeader('Content-Type', 'application/json').end('{}');
      });
    });
    await new Promise<void>((resolve) =>
      collector.listen(0, '127.0.0.1', resolve),
    );
    const { port } = collector.address() as AddressInfo;
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', `http://127.0.0.1:${port}`);

    const { startTracing, shutdownTracing } =
      await import('../src/observability/tracing.js');
    startTracing('flower-api-e2e');

    const { Test } = await import('@nestjs/testing');
    const { default: request } = await import('supertest');
    const { inArray } = await import('drizzle-orm');
    const { AppModule } = await import('../src/app.module.js');
    const { DATABASE } = await import('../src/database/database.module.js');
    const { users } = await import('../src/identity/identity.schema.js');
    const { SessionStore } = await import('../src/identity/session.store.js');
    const { UsersService } = await import('../src/identity/users.service.js');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app: INestApplication<App> = moduleRef.createNestApplication();
    await app.init();
    const sessions = app.get(SessionStore);
    const createdIds: string[] = [];

    const tokenOf = async (role: StaffRole): Promise<string> => {
      const user = await app.get(UsersService).create({
        email: `e2e-${role}-${randomUUID()}@example.com`,
        name: `E2E ${role}`,
        password: randomUUID(),
        role,
        locationIds: [],
      });
      createdIds.push(user.id);
      return (await sessions.create(user.id)).token;
    };
    const get = (url: string, token?: string) => {
      const call = request(app.getHttpServer()).get(url);
      return token ? call.set('Authorization', `Bearer ${token}`) : call;
    };

    try {
      const owner = await tokenOf('owner');
      const florist = await tokenOf('florist');
      statuses.public = (await get('/health')).status;
      statuses.anonymous = (await get('/staff')).status;
      statuses.florist = (await get('/staff', florist)).status;
      statuses.owner = (await get('/staff', owner)).status;
    } finally {
      for (const id of createdIds) await sessions.revokeAll(id);
      if (createdIds.length)
        await app
          .get(DATABASE)
          .delete(users)
          .where(inArray(users.id, createdIds));
      await app.close();
      // Sends the buffered spans to the collector.
      await shutdownTracing();
    }
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await new Promise((resolve) => collector.close(resolve));
  });

  // The instrumentation replaces every route handler with a wrapper, and the
  // guards read @Public() and @RequirePermission() from it. Metadata lost on
  // the way would open the permission-guarded routes to every role.
  it('keeps the access rules of the routes', () => {
    expect(statuses).toEqual({
      public: 200,
      anonymous: 401,
      florist: 403,
      owner: 200,
    });
  });

  it('puts the controller and its handler between the route and the query', () => {
    const paths = received
      .filter((s) => s.name.startsWith('pg.query'))
      .map((s) => pathToRoot(s).join(' < '));
    expect(paths).toContainEqual(
      expect.stringMatching(
        /^pg\.query.* < list < StaffController\.list < request handler - \/staff < .*GET/,
      ),
    );
  });

  it('records a request stopped by a guard without a handler span', () => {
    const controllers = received.filter(
      (s) => s.scope === NEST_SCOPE && s.name === 'StaffController.list',
    );
    const handlers = received.filter(
      (s) => s.scope === NEST_SCOPE && s.name === 'list',
    );
    expect(controllers).toHaveLength(3);
    expect(handlers).toHaveLength(1);
  });
});
